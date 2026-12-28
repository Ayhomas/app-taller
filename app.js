const { jsPDF } = window.jspdf;

const firebaseConfig = {
    apiKey: "AIzaSyCLp5CGnQlzHk74BURQHnbbPXjLR9f0IY0",
    authDomain: "app-fullcamper.firebaseapp.com",
    databaseURL: "https://app-fullcamper-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "app-fullcamper",
    storageBucket: "app-fullcamper.firebasestorage.app",
    messagingSenderId: "1058209128963",
    appId: "1:1058209128963:web:a8f5a6650b5c4e77fe2436"
};

let db = null;
let firebaseReady = false;

try {
    firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    firebaseReady = true;
    console.log('✅ Firebase OK');
} catch (err) {
    console.error('❌ Firebase error:', err);
}

class App {
    constructor() {
        this.orders = [];
        this.settings = {
            catalog: [
                {n:'Box 1h', p:15, c:0},
                {n:'Aceite 5L', p:38, c:20},
                {n:'Filtro', p:12, c:5}
            ],
            templates: [
                {name:'Vehículo listo', text:'Hola {nombre}, tu {matricula} ya está listo para recoger. Total: {total}€. ¡Gracias!'},
                {name:'Presupuesto', text:'Hola {nombre}, te enviamos presupuesto para {matricula}: {total}€. ¿Lo aprobamos?'},
                {name:'Necesitamos aprobación', text:'Hola {nombre}, necesitamos tu aprobación para continuar con el trabajo en {matricula}. Llámanos cuando puedas.'}
            ]
        };
        this.currentId = null;
        this.tempPhotos = [];
        this.recognition = null;
        this.userId = 'user_' + Date.now();
        this.canvasNew = null;
        this.ctxNew = null;
        this.runningTimer = null;
    }

    async init() {
        try {
            this.loadFromLocalStorage();
            if (firebaseReady && db) {
                await this.loadFromFirebase();
                this.setupRealtimeListeners();
            }
            this.canvasNew = document.getElementById('sig-canvas-new');
            if (this.canvasNew) {
                this.ctxNew = this.canvasNew.getContext('2d');
                this.setupSignature();
            }
            this.loadSettingsUI();
            this.renderCatalogBtns();
            this.renderList();
            
            const now = new Date();
            const monthInput = document.getElementById('sum-month');
            if (monthInput) monthInput.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
            const yearInput = document.getElementById('annual-year');
            if (yearInput) yearInput.value = now.getFullYear();
            
            // Listeners para el modal de tiempo manual
            const manualStart = document.getElementById('manual-start');
            const manualEnd = document.getElementById('manual-end');
            if (manualStart) manualStart.addEventListener('change', () => this.updateManualPreview());
            if (manualEnd) manualEnd.addEventListener('change', () => this.updateManualPreview());
            
            this.updateSync('synced', 'Listo ✓');
            console.log('✅ App init OK');
        } catch (err) {
            console.error('❌ Error init:', err);
        }
    }

    // ============================================
    // DATOS
    // ============================================
    loadFromLocalStorage() {
        try {
            const o = localStorage.getItem('taller_orders');
            if (o) this.orders = JSON.parse(o);
            const s = localStorage.getItem('taller_settings');
            if (s) this.settings = {...this.settings, ...JSON.parse(s)};
        } catch (e) { console.error(e); }
    }

    saveToLocalStorage() {
        try {
            localStorage.setItem('taller_orders', JSON.stringify(this.orders));
            localStorage.setItem('taller_settings', JSON.stringify(this.settings));
        } catch (e) { console.error(e); }
    }

    async loadFromFirebase() {
        try {
            const snap = await db.collection('orders').get();
            this.orders = snap.docs.map(d => ({ id: parseInt(d.id), ...d.data() }));
            const sDoc = await db.collection('settings').doc('main').get();
            if (sDoc.exists) this.settings = {...this.settings, ...sDoc.data()};
            else await this.saveSettingsToFirebase();
            this.saveToLocalStorage();
        } catch (e) { console.error('Error Firebase:', e); }
    }

    setupRealtimeListeners() {
        db.collection('orders').onSnapshot((snap) => {
            snap.docChanges().forEach(ch => {
                const data = ch.doc.data();
                const order = { id: parseInt(ch.doc.id), ...data };
                if (ch.type === 'added' || ch.type === 'modified') {
                    const i = this.orders.findIndex(o => o.id === order.id);
                    if (i >= 0) this.orders[i] = order;
                    else this.orders.push(order);
                } else if (ch.type === 'removed') {
                    this.orders = this.orders.filter(o => o.id !== order.id);
                }
            });
            this.saveToLocalStorage();
            if (document.getElementById('screen-main').classList.contains('active')) this.renderList();
            // Si estamos en detalle, actualizar tiempos
            if (document.getElementById('screen-detail').classList.contains('active') && this.currentId) {
                const o = this.orders.find(x => x.id === this.currentId);
                if (o) {
                    this.renderTimeLogs(o.timeLogs);
                    this.updateRunningIndicator(o);
                }
            }
            this.updateSync('synced', 'Sincronizado ✓');
        }, (err) => {
            console.error('Listener error:', err);
            this.updateSync('offline', 'Sin conexión');
        });

        db.collection('settings').doc('main').onSnapshot((doc) => {
            if (doc.exists) {
                this.settings = {...this.settings, ...doc.data()};
                this.loadSettingsUI();
                this.renderCatalogBtns();
            }
        });
    }

    updateSync(status, text) {
        const el = document.getElementById('sync-indicator');
        const txt = document.getElementById('sync-text');
        if (!el || !txt) return;
        el.classList.remove('hidden', 'synced', 'offline');
        if (status === 'synced') el.classList.add('synced');
        else if (status === 'offline') el.classList.add('offline');
        txt.textContent = text;
        if (status === 'synced') setTimeout(() => el.classList.add('hidden'), 3000);
    }

    async getNextInvoiceNumber() {
        const year = new Date().getFullYear();
        if (firebaseReady && db) {
            try {
                const counterRef = db.collection('counters').doc(`invoice_${year}`);
                const newNumber = await db.runTransaction(async (t) => {
                    const doc = await t.get(counterRef);
                    const current = doc.exists ? (doc.data().current || 0) : 0;
                    t.set(counterRef, { current: current + 1, year: year });
                    return current + 1;
                });
                return `FAC-${year}-${String(newNumber).padStart(3,'0')}`;
            } catch (e) { console.error('Error contador:', e); }
        }
        const count = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(year)).length + 1;
        return `FAC-${year}-${String(count).padStart(3,'0')}`;
    }

    async saveOrderToFirebase(order) {
        if (!firebaseReady || !db) { this.saveToLocalStorage(); return; }
        const data = { ...order };
        const id = data.id;
        delete data.id;
        data.lastModified = new Date().toISOString();
        try {
            this.updateSync('syncing', 'Sincronizando...');
            await db.collection('orders').doc(id.toString()).set(data);
            this.saveToLocalStorage();
        } catch (e) {
            console.error(e);
            this.saveToLocalStorage();
            this.updateSync('offline', 'Guardado local');
        }
    }

    async saveSettingsToFirebase() {
        if (!firebaseReady || !db) { this.saveToLocalStorage(); return; }
        try {
            await db.collection('settings').doc('main').set(this.settings);
            this.saveToLocalStorage();
        } catch (e) {
            console.error(e);
            this.saveToLocalStorage();
        }
    }

    // ============================================
    // FIRMA
    // ============================================
    setupSignature() {
        if (!this.canvasNew || !this.ctxNew) return;
        const canvas = this.canvasNew;
        const ctx = this.ctxNew;
        let drawing = false;
        ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#000';
        const getPos = (e) => {
            const rect = canvas.getBoundingClientRect();
            const cx = e.touches ? e.touches[0].clientX : e.clientX;
            const cy = e.touches ? e.touches[0].clientY : e.clientY;
            return { x: cx - rect.left, y: cy - rect.top };
        };
        const start = (e) => { if (e.type === 'touchstart') e.preventDefault(); drawing = true; const {x,y} = getPos(e); ctx.beginPath(); ctx.moveTo(x, y); };
        const draw = (e) => { if (!drawing) return; if (e.type === 'touchmove') e.preventDefault(); const {x,y} = getPos(e); ctx.lineTo(x, y); ctx.stroke(); };
        const end = () => { drawing = false; };
        canvas.addEventListener('mousedown', start);
        canvas.addEventListener('mousemove', draw);
        canvas.addEventListener('mouseup', end);
        canvas.addEventListener('touchstart', start, {passive:false});
        canvas.addEventListener('touchmove', draw, {passive:false});
        canvas.addEventListener('touchend', end);
    }

    clearSig() {
        if (this.ctxNew && this.canvasNew) this.ctxNew.clearRect(0, 0, this.canvasNew.width, this.canvasNew.height);
    }

    // ============================================
    // VALIDACIÓN NIF/CIF
    // ============================================
    validateNIF(input) {
        const value = input.value.toUpperCase().trim();
        const errorDiv = document.getElementById('nif-error');
        if (!value) { errorDiv.style.display = 'none'; return true; }
        const dniRegex = /^[0-9]{8}[A-Z]$/;
        const nieRegex = /^[XYZ][0-9]{7}[A-Z]$/;
        const cifRegex = /^[ABCDEFGHJKLMNPQRSUVW][0-9]{7}[0-9A-J]$/;
        const valid = dniRegex.test(value) || nieRegex.test(value) || cifRegex.test(value);
        errorDiv.style.display = valid ? 'none' : 'block';
        return valid;
    }

    // ============================================
    // NAVEGACIÓN
    // ============================================
    nav(screen) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        const target = document.getElementById(`screen-${screen}`);
        if (target) target.classList.add('active');
        window.scrollTo(0, 0);
        if (screen === 'main') this.renderList();
        if (screen === 'summary') this.renderSum();
        if (screen === 'annual') this.renderAnnual();
    }

    // ============================================
    // LISTAS
    // ============================================
    renderList(filter = '') {
        const act = document.getElementById('list-active');
        const done = document.getElementById('list-done');
        if (!act || !done) return;
        act.innerHTML = ''; done.innerHTML = '';
        
        const f = this.orders.filter(o => {
            const name = o.cli && o.cli.name && o.cli.name.toLowerCase().includes(filter.toLowerCase());
            const plate = o.veh && o.veh.plate && o.veh.plate.includes(filter.toUpperCase());
            const invoice = o.invoice && o.invoice.toLowerCase().includes(filter.toLowerCase());
            return name || plate || invoice;
        }).sort((a,b) => {
            if (a.urgent && !b.urgent) return -1;
            if (!a.urgent && b.urgent) return 1;
            return b.id - a.id;
        });

        const count = document.getElementById('count-active');
        if (count) count.innerText = this.orders.filter(o => o.status === 'active').length;

        f.forEach(o => {
            if (o.status === 'active') {
                const div = document.createElement('div');
                div.className = 'order-card' + (o.urgent ? ' urgent' : '');
                div.innerHTML = `<h4>${o.veh.plate}</h4><p>${o.cli.name} • ${(o.work||'').substring(0,40)}...</p>`;
                div.onclick = () => this.openDetail(o.id);
                act.appendChild(div);
            } else {
                const div = document.createElement('div');
                div.className = 'simple-item' + (o.paid ? '' : ' unpaid') + (o.urgent ? ' urgent' : '');
                const icon = o.paid ? '✅' : '💳';
                div.innerHTML = `<span><strong>${o.veh.plate}</strong> ${o.cli.name} ${icon}</span> <span style="color:var(--success); font-weight:bold">${(o.totals?.total||0).toFixed(0)}€</span>`;
                div.onclick = () => this.openDetail(o.id);
                done.appendChild(div);
            }
        });
    }

    search() { this.renderList(document.getElementById('searchInput').value); }

    // ============================================
    // NUEVA ORDEN
    // ============================================
    newOrder() {
        const form = document.getElementById('form-new');
        if (form) form.reset();
        const hist = document.getElementById('hist-msg');
        if (hist) hist.style.display = 'none';
        const photos = document.getElementById('photos-preview');
        if (photos) photos.innerHTML = '';
        const nifErr = document.getElementById('nif-error');
        if (nifErr) nifErr.style.display = 'none';
        this.tempPhotos = [];
        this.clearSig();
        this.nav('form');
    }

    async saveNewOrder(e) {
        if (e) e.preventDefault();
        try {
            const id = Date.now();
            const invoice = await this.getNextInvoiceNumber();
            
            const order = {
                id: id,
                invoice: invoice,
                createdAt: new Date().toISOString(),
                status: 'active',
                paid: false,
                urgent: document.getElementById('f-urgent').checked,
                veh: {
                    plate: document.getElementById('f-plate').value.toUpperCase(),
                    brand: document.getElementById('f-brand').value,
                    km: document.getElementById('f-km').value
                },
                cli: {
                    name: document.getElementById('f-name').value,
                    nif: document.getElementById('f-nif').value,
                    addr: document.getElementById('f-addr').value,
                    city: document.getElementById('f-city').value,
                    prov: document.getElementById('f-prov').value,
                    cp: document.getElementById('f-cp').value,
                    phone: document.getElementById('f-phone').value
                },
                work: document.getElementById('f-work').value,
                notes: document.getElementById('f-notes').value,
                photos: this.tempPhotos,
                timeLogs: [],
                rate: 0,
                discount: 0,
                mats: [],
                totals: { labor:0, mat:0, subtotal:0, discount:0, base:0, iva:0, total:0, profit:0 },
                sig: this.canvasNew ? this.canvasNew.toDataURL() : '',
                safe: document.getElementById('f-safe').checked
            };
            
            await this.saveOrderToFirebase(order);
            this.updateSync('synced', '✅ Orden creada');
            this.nav('main');
        } catch (e) {
            console.error(e);
            alert('Error: ' + e.message);
        }
    }

    // ============================================
    // DETALLE
    // ============================================
    openDetail(id) {
        this.currentId = id;
        const o = this.orders.find(x => x.id === id);
        if (!o) return;

        document.getElementById('d-id').innerText = o.invoice;
        document.getElementById('d-veh').innerText = `${o.veh.plate} | ${o.veh.brand} (${o.veh.km}km)`;
        document.getElementById('d-loc').innerText = `${o.cli.city||''} (${o.cli.prov||''})`;
        document.getElementById('d-cli').innerText = o.cli.name;
        document.getElementById('d-phone').innerText = o.cli.phone;
        
        const btnFinish = document.getElementById('btn-finish');
        const btnReopen = document.getElementById('btn-reopen');
        const btnDelete = document.getElementById('btn-delete');
        
        if (o.status === 'active') {
            btnFinish.style.display = 'block';
            btnReopen.style.display = 'none';
            btnDelete.style.display = 'block';
            btnDelete.disabled = false;
            btnDelete.textContent = '🗑️ Eliminar Orden';
        } else {
            btnFinish.style.display = 'none';
            btnReopen.style.display = 'block';
            btnDelete.style.display = 'block';
            btnDelete.disabled = true;
            btnDelete.textContent = '🔒 No se puede eliminar (finalizada)';
        }
        
        document.getElementById('d-urgent').checked = o.urgent || false;
        document.getElementById('d-rate').value = o.rate || 0;
        document.getElementById('d-discount').value = o.discount || 0;
        
        const notesField = document.getElementById('d-notes');
        if (notesField) notesField.value = o.notes || '';

        const photosCard = document.getElementById('card-photos');
        const photosDiv = document.getElementById('detail-photos');
        if (o.photos && o.photos.length > 0) {
            photosCard.style.display = 'block';
            photosDiv.innerHTML = o.photos.map(p =>
                `<div class="photo-thumb"><img src="${p}" onclick="app.showPhoto('${p}')"></div>`
            ).join('');
        } else {
            photosCard.style.display = 'none';
        }

        this.renderTimeLogs(o.timeLogs);
        this.updateRunningIndicator(o);
        
        const mList = document.getElementById('mat-list');
        mList.innerHTML = '';
        (o.mats || []).forEach(m => this.addMatRow(m.n, m.q, m.p, m.c));
        
        this.calcCosts();
        this.nav('detail');
    }

    showPhoto(src) {
        document.getElementById('modal-photo-img').src = src;
        document.getElementById('modal-photo').classList.add('show');
    }

    // ============================================
    // CONTROL DE TIEMPOS MEJORADO
    // ============================================
    
    // INICIAR CONTADOR - Guarda fecha/hora completa en Firebase
    async startTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        
        // Si ya hay un temporizador en curso, no hacer nada
        if (o.runningSince) {
            alert('⚠️ Ya hay un temporizador en curso. Páralo primero.');
            return;
        }
        
        // Guardar timestamp ISO completo (fecha + hora)
        o.runningSince = new Date().toISOString();
        if (!o.timeLogs) o.timeLogs = [];
        
        await this.saveOrderToFirebase(o);
        
        // Actualizar UI
        document.getElementById('btn-start').style.display = 'none';
        document.getElementById('btn-stop').style.display = 'flex';
        this.updateRunningIndicator(o);
        
        this.updateSync('synced', '▶️ Temporizador iniciado');
    }

    // PARAR CONTADOR - Guarda fecha/hora completa
    async stopTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o || !o.runningSince) return;
        
        const start = new Date(o.runningSince);
        const end = new Date();
        
        // Crear registro completo con fecha/hora de inicio y fin
        const log = {
            id: Date.now(),
            start: start.toISOString(),      // Fecha y hora completas de inicio
            end: end.toISOString(),           // Fecha y hora completas de fin
            durationMs: end - start,
            manual: false,
            note: ''
        };
        
        if (!o.timeLogs) o.timeLogs = [];
        o.timeLogs.push(log);
        
        // Limpiar el temporizador en curso
        delete o.runningSince;
        
        await this.saveOrderToFirebase(o);
        
        // Actualizar UI
        document.getElementById('btn-start').style.display = 'flex';
        document.getElementById('btn-stop').style.display = 'none';
        this.updateRunningIndicator(o);
        this.renderTimeLogs(o.timeLogs);
        this.calcCosts();
        
        this.updateSync('synced', '⏹️ Periodo guardado');
    }

    // ACTUALIZAR INDICADOR DE TIEMPO EN CURSO
    updateRunningIndicator(o) {
        const indicator = document.getElementById('running-indicator');
        const sinceEl = document.getElementById('running-since');
        const btnStart = document.getElementById('btn-start');
        const btnStop = document.getElementById('btn-stop');
        
        if (!indicator || !sinceEl) return;
        
        // Limpiar timer anterior
        if (this.runningTimer) {
            clearInterval(this.runningTimer);
            this.runningTimer = null;
        }
        
        if (o.runningSince) {
            // Hay un temporizador en curso
            indicator.style.display = 'flex';
            btnStart.style.display = 'none';
            btnStop.style.display = 'flex';
            
            const startDate = new Date(o.runningSince);
            
            // Función para actualizar el display
            const updateDisplay = () => {
                const now = new Date();
                const diffMs = now - startDate;
                const hours = Math.floor(diffMs / 3600000);
                const mins = Math.floor((diffMs % 3600000) / 60000);
                const secs = Math.floor((diffMs % 60000) / 1000);
                
                sinceEl.innerHTML = `
                    Iniciado: ${startDate.toLocaleDateString()} a las ${startDate.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}<br>
                    <strong style="font-size:16px">${String(hours).padStart(2,'0')}:${String(mins).padStart(2,'0')}:${String(secs).padStart(2,'0')}</strong>
                `;
            };
            
            updateDisplay();
            this.runningTimer = setInterval(updateDisplay, 1000);
        } else {
            // No hay temporizador en curso
            indicator.style.display = 'none';
            btnStart.style.display = 'flex';
            btnStop.style.display = 'none';
        }
    }

    // MOSTRAR MODAL DE TIEMPO MANUAL
    showManualTimeModal() {
        const now = new Date();
        const localISO = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        
        const manualStart = document.getElementById('manual-start');
        const manualEnd = document.getElementById('manual-end');
        const manualNote = document.getElementById('manual-note');
        
        // Por defecto: hoy de 9:00 a 10:00
        const today9 = new Date(now);
        today9.setHours(9, 0, 0, 0);
        const today10 = new Date(now);
        today10.setHours(10, 0, 0, 0);
        
        manualStart.value = new Date(today9.getTime() - today9.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        manualEnd.value = new Date(today10.getTime() - today10.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        manualNote.value = '';
        
        this.updateManualPreview();
        document.getElementById('modal-manual-time').classList.add('show');
    }

    // ACTUALIZAR PREVIEW DE DURACIÓN
    updateManualPreview() {
        const startVal = document.getElementById('manual-start').value;
        const endVal = document.getElementById('manual-end').value;
        const preview = document.getElementById('manual-preview');
        const durationEl = document.getElementById('manual-duration');
        
        if (!startVal || !endVal) {
            preview.style.display = 'none';
            return;
        }
        
        const start = new Date(startVal);
        const end = new Date(endVal);
        
        if (end <= start) {
            preview.style.display = 'block';
            preview.style.background = 'var(--danger-light)';
            preview.style.borderColor = 'var(--danger)';
            durationEl.innerText = '⚠️ La hora de fin debe ser posterior a la de inicio';
            return;
        }
        
        preview.style.display = 'block';
        preview.style.background = 'var(--success-light)';
        preview.style.borderColor = 'var(--success)';
        
        const diffMs = end - start;
        const hours = Math.floor(diffMs / 3600000);
        const mins = Math.round((diffMs % 3600000) / 60000);
        
        durationEl.innerText = `${hours}h ${String(mins).padStart(2,'0')}min (${(diffMs/3600000).toFixed(2)} horas)`;
    }

    // GUARDAR TIEMPO MANUAL
    async saveManualTime() {
        const startVal = document.getElementById('manual-start').value;
        const endVal = document.getElementById('manual-end').value;
        const note = document.getElementById('manual-note').value.trim();
        
        if (!startVal || !endVal) {
            alert('⚠️ Debes indicar fecha/hora de inicio y fin');
            return;
        }
        
        const start = new Date(startVal);
        const end = new Date(endVal);
        
        if (end <= start) {
            alert('⚠️ La hora de fin debe ser posterior a la de inicio');
            return;
        }
        
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        
        const log = {
            id: Date.now(),
            start: start.toISOString(),
            end: end.toISOString(),
            durationMs: end - start,
            manual: true,
            note: note
        };
        
        if (!o.timeLogs) o.timeLogs = [];
        o.timeLogs.push(log);
        
        await this.saveOrderToFirebase(o);
        
        document.getElementById('modal-manual-time').classList.remove('show');
        this.renderTimeLogs(o.timeLogs);
        this.calcCosts();
        
        this.updateSync('synced', '✅ Tiempo manual añadido');
    }

    // ELIMINAR PERIODO DE TIEMPO
    async deleteTimeLog(logId) {
        if (!confirm('¿Eliminar este periodo de tiempo?')) return;
        
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        
        o.timeLogs = (o.timeLogs || []).filter(l => l.id !== logId);
        await this.saveOrderToFirebase(o);
        
        this.renderTimeLogs(o.timeLogs);
        this.calcCosts();
        
        this.updateSync('synced', '🗑️ Periodo eliminado');
    }

    // RENDERIZAR LISTA DE TIEMPOS (MEJORADA)
    renderTimeLogs(logs) {
        const c = document.getElementById('time-logs-list');
        if (!c) return;
        c.innerHTML = '';
        
        let totalMs = 0;
        const sortedLogs = [...(logs || [])].sort((a,b) => new Date(b.start) - new Date(a.start));
        
        sortedLogs.forEach(log => {
            totalMs += log.durationMs;
            const start = new Date(log.start);
            const end = new Date(log.end);
            const hours = Math.floor(log.durationMs / 3600000);
            const mins = Math.round((log.durationMs % 3600000) / 60000);
            
            const div = document.createElement('div');
            div.className = 'log-item-extended' + (log.manual ? ' manual' : '');
            div.innerHTML = `
                <button class="log-delete" onclick="app.deleteTimeLog(${log.id})" title="Eliminar periodo">×</button>
                <div class="log-header">
                    <span class="log-date">${start.toLocaleDateString('es-ES', {weekday:'short', day:'numeric', month:'short'})}</span>
                    <span class="log-duration">+${hours}h ${String(mins).padStart(2,'0')}m</span>
                </div>
                <div class="log-times">
                    <span>🕐 ${start.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}</span>
                    <span>→</span>
                    <span>🕐 ${end.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}</span>
                </div>
                ${log.note ? `<div class="log-note">📝 ${log.note}</div>` : ''}
            `;
            c.appendChild(div);
        });
        
        const totalHours = Math.floor(totalMs / 3600000);
        const totalMins = Math.round((totalMs % 3600000) / 60000);
        document.getElementById('total-hours-display').innerText = `${totalHours}h ${String(totalMins).padStart(2,'0')}m`;
        
        const o = this.orders.find(x => x.id === this.currentId);
        if (o) o.totalHoursDecimal = totalMs / 3600000;
    }

    // ============================================
    // OTRAS FUNCIONES DE ORDEN
    // ============================================
    async reopenOrder() {
        if (!confirm('¿Reabrir esta orden? Volverá al estado activo.')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.status = 'active';
        await this.saveOrderToFirebase(o);
        this.updateSync('synced', '🔄 Orden reabierta');
        this.openDetail(this.currentId);
    }

    async duplicateOrder() {
        if (!confirm('¿Duplicar esta orden?')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const newId = Date.now();
        const invoice = await this.getNextInvoiceNumber();
        const newOrder = {
            ...JSON.parse(JSON.stringify(o)),
            id: newId,
            invoice: invoice,
            createdAt: new Date().toISOString(),
            status: 'active',
            paid: false,
            timeLogs: [],
            totals: { labor:0, mat:0, subtotal:0, discount:0, base:0, iva:0, total:0, profit:0 }
        };
        await this.saveOrderToFirebase(newOrder);
        this.updateSync('synced', '📋 Orden duplicada');
        this.nav('main');
    }

    async toggleUrgent() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.urgent = document.getElementById('d-urgent').checked;
        await this.saveOrderToFirebase(o);
    }

    async deleteOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.status !== 'active') {
            alert('⚠️ No se puede eliminar una orden ya finalizada.');
            return;
        }
        const confirmText = `¿ELIMINAR esta orden?\n\n📋 ${o.invoice}\n🚗 ${o.veh.plate}\n👤 ${o.cli.name}\n\n⚠️ Esta acción NO se puede deshacer.`;
        if (!confirm(confirmText)) return;
        try {
            this.updateSync('syncing', 'Eliminando...');
            if (firebaseReady && db) await db.collection('orders').doc(o.id.toString()).delete();
            this.orders = this.orders.filter(x => x.id !== o.id);
            this.saveToLocalStorage();
            this.updateSync('synced', '🗑️ Orden eliminada');
            this.nav('main');
        } catch (e) {
            console.error(e);
            alert('Error: ' + e.message);
        }
    }

    // ============================================
    // FOTOS
    // ============================================
    takePhoto() { document.getElementById('photo-input').click(); }

    async handlePhoto(input) {
        if (!input.files || !input.files[0]) return;
        try {
            const compressed = await this.compressImage(input.files[0], 800, 0.6);
            this.tempPhotos.push(compressed);
            this.renderTempPhotos();
        } catch (e) { alert('Error foto'); }
        input.value = '';
    }

    compressImage(file, maxW, quality) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let w = img.width, h = img.height;
                    if (w > maxW) { h = (h * maxW) / w; w = maxW; }
                    canvas.width = w; canvas.height = h;
                    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                    resolve(canvas.toDataURL('image/jpeg', quality));
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        });
    }

    renderTempPhotos() {
        const div = document.getElementById('photos-preview');
        div.innerHTML = this.tempPhotos.map((p, i) =>
            `<div class="photo-thumb"><img src="${p}"><button type="button" class="remove-photo" onclick="app.removeTempPhoto(${i})">×</button></div>`
        ).join('');
    }

    removeTempPhoto(i) { this.tempPhotos.splice(i, 1); this.renderTempPhotos(); }

    // ============================================
    // VOZ
    // ============================================
    voice(targetId) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) { alert('Dictado no soportado. Usa Chrome.'); return; }
        if (!this.recognition) {
            this.recognition = new SR();
            this.recognition.lang = 'es-ES';
            this.recognition.continuous = false;
        }
        const target = document.getElementById(targetId);
        const btn = document.querySelector(`[onclick="app.voice('${targetId}')"]`);
        this.recognition.onstart = () => { if (btn) btn.classList.add('recording'); };
        this.recognition.onresult = (e) => {
            target.value += (target.value ? ' ' : '') + e.results[0][0].transcript;
            if (btn) btn.classList.remove('recording');
        };
        this.recognition.onerror = () => { if (btn) btn.classList.remove('recording'); };
        this.recognition.onend = () => { if (btn) btn.classList.remove('recording'); };
        try { this.recognition.start(); } catch (e) {}
    }

    async finishOrder() {
        if (!confirm('¿Finalizar orden? Se habilitará la facturación.')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        // Si hay temporizador en curso, pararlo automáticamente
        if (o.runningSince) {
            await this.stopTimeLog();
        }
        o.status = 'completed';
        await this.saveOrderToFirebase(o);
        this.openDetail(this.currentId);
    }

    checkAndPdf() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.status !== 'completed') { alert('⚠️ Finaliza la orden primero'); return; }
        this.pdf('factura');
    }

    calcCosts() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.rate = parseFloat(document.getElementById('d-rate').value) || 0;
        o.discount = parseFloat(document.getElementById('d-discount').value) || 0;
        const hours = o.totalHoursDecimal || 0;
        const labor = hours * o.rate;
        let matTotal = 0, matCost = 0;
        document.querySelectorAll('.mat-row').forEach(r => {
            const q = parseFloat(r.querySelector('.mq').value) || 0;
            const p = parseFloat(r.querySelector('.mp').value) || 0;
            const c = parseFloat(r.querySelector('.mc').value) || 0;
            matTotal += q * p;
            matCost += q * c;
        });
        const subtotal = labor + matTotal;
        const discountAmount = subtotal * (o.discount / 100);
        const base = subtotal - discountAmount;
        const iva = base * 0.21;
        const total = base + iva;
        const profit = total - matCost;
        
        document.getElementById('t-labor').innerText = labor.toFixed(2)+'€';
        document.getElementById('t-mat').innerText = matTotal.toFixed(2)+'€';
        document.getElementById('t-subtotal').innerText = subtotal.toFixed(2)+'€';
        document.getElementById('t-base').innerText = base.toFixed(2)+'€';
        document.getElementById('t-iva').innerText = iva.toFixed(2)+'€';
        document.getElementById('t-total').innerText = total.toFixed(2)+'€';
        document.getElementById('t-profit').innerText = profit.toFixed(2)+'€';
        
        const discountRow = document.getElementById('discount-row');
        if (o.discount > 0) {
            discountRow.style.display = 'flex';
            document.getElementById('t-discount').innerText = `-${discountAmount.toFixed(2)}€ (${o.discount}%)`;
        } else {
            discountRow.style.display = 'none';
        }
        
        o.totals = {labor, mat:matTotal, cost:matCost, subtotal, discount:discountAmount, base, iva, total, profit};
    }

    // ============================================
    // MATERIALES
    // ============================================
    renderCatalogBtns() {
        const c = document.getElementById('cat-btns');
        if (!c) return;
        c.innerHTML = '';
        (this.settings.catalog || []).forEach(item => {
            const b = document.createElement('div');
            b.className = 'chip';
            b.innerText = `${item.n} (${item.p}€)`;
            b.onclick = () => this.addFromCat(item);
            c.appendChild(b);
        });
    }

    addFromCat(item) {
        const rows = document.querySelectorAll('.mat-row');
        let found = false;
        rows.forEach(r => {
            if (r.querySelector('.mn').value === item.n) {
                r.querySelector('.mq').value = parseInt(r.querySelector('.mq').value) + 1;
                found = true;
            }
        });
        if (!found) this.addMatRow(item.n, 1, item.p, item.c || 0);
        this.calcCosts();
    }

    addMat() { this.addMatRow('', 1, 0, 0); }

    addMatRow(n, q, p, c) {
        const d = document.createElement('div');
        d.className = 'mat-row';
        d.innerHTML = `
            <input class="mn" value="${n}" placeholder="Concepto">
            <input class="mq" type="number" value="${q}" oninput="app.calcCosts()">
            <input class="mp" type="number" value="${p}" step="0.01" oninput="app.calcCosts()">
            <input class="mc" type="number" value="${c||0}" step="0.01" oninput="app.calcCosts()" style="display:none">
            <button class="btn-clear" onclick="this.parentElement.remove(); app.calcCosts()">×</button>
        `;
        document.getElementById('mat-list').appendChild(d);
    }

    async saveDetail() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const notesField = document.getElementById('d-notes');
        if (notesField) o.notes = notesField.value;
        o.mats = [];
        document.querySelectorAll('.mat-row').forEach(r => {
            o.mats.push({
                n: r.querySelector('.mn').value,
                q: r.querySelector('.mq').value,
                p: r.querySelector('.mp').value,
                c: r.querySelector('.mc').value
            });
        });
        await this.saveOrderToFirebase(o);
        this.updateSync('synced', '✅ Cambios guardados');
    }

    // ============================================
    // HISTORIAL
    // ============================================
    checkHistory(plate) {
        plate = plate.toUpperCase().trim();
        if (!plate) return;
        const hist = this.orders.filter(o => o.veh && o.veh.plate === plate).sort((a,b) => b.id - a.id);
        if (hist.length > 0) {
            const last = hist[0];
            ['name','nif','phone','addr','city','prov','cp'].forEach(k => {
                if (last.cli && last.cli[k]) document.getElementById(`f-${k}`).value = last.cli[k];
            });
            if (last.veh && last.veh.brand) document.getElementById('f-brand').value = last.veh.brand;
            document.getElementById('hist-msg').style.display = 'block';
        }
    }

    showHistModal() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const hist = this.orders.filter(x => x.veh && x.veh.plate === o.veh.plate).sort((a,b) => b.id - a.id);
        document.getElementById('hist-content').innerHTML = hist.map(h => {
            const photosHtml = (h.photos && h.photos.length > 0) ? 
                `<div style="display:flex; gap:4px; margin-top:6px; flex-wrap:wrap">${h.photos.slice(0,4).map(p => `<img src="${p}" style="width:50px; height:50px; object-fit:cover; border-radius:4px; cursor:pointer" onclick="app.showPhoto('${p}')">`).join('')}</div>` : '';
            return `
                <div style="border-bottom:1px solid #eee; padding:10px 0">
                    <div style="display:flex; justify-content:space-between">
                        <strong>${new Date(h.createdAt).toLocaleDateString()}</strong>
                        <span>${(h.totals?.total||0).toFixed(2)}€ ${h.paid?'✅':'💳'}</span>
                    </div>
                    <div style="font-size:13px; color:#666; margin-top:4px">${h.work}</div>
                    ${h.notes ? `<div style="font-size:12px; color:#999; margin-top:4px; font-style:italic">📝 ${h.notes}</div>` : ''}
                    ${photosHtml}
                </div>
            `;
        }).join('');
        document.getElementById('modal-hist').classList.add('show');
    }

    // ============================================
    // PDF (con desglose completo de tiempos)
    // ============================================
    pdf(type) {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const doc = new jsPDF();
        const s = this.settings;
        const color = [37, 99, 235];
        
        doc.setFillColor(...color);
        doc.rect(0, 0, 210, 40, 'F');
        doc.setTextColor(255, 255, 255);
        if (s.logo) { try { doc.addImage(s.logo, 'JPEG', 10, 5, 30, 30); } catch(e){} }
        doc.setFontSize(20);
        doc.text(s.name || 'TALLER', 50, 20);
        doc.setFontSize(10);
        doc.text(`${s.addr || ''} | NIF: ${s.nif || ''}`, 50, 28);
        doc.text(`${s.phone || ''} | ${s.email || ''}`, 50, 34);
        
        doc.setTextColor(50, 50, 50);
        doc.setFontSize(16);
        doc.text(type === 'factura' ? `FACTURA ${o.invoice}` : 'RESGUARDO DE ENTRADA', 105, 60, {align:'center'});
        doc.setFontSize(10);
        doc.setTextColor(100, 100, 100);
        doc.text(`Fecha: ${new Date().toLocaleDateString()}`, 105, 66, {align:'center'});
        
        doc.setDrawColor(220, 220, 220);
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(10, 75, 190, 45, 3, 3, 'FD');
        doc.setTextColor(37, 99, 235);
        doc.setFontSize(11);
        doc.text('CLIENTE', 15, 85);
        doc.text('VEHÍCULO', 110, 85);
        doc.setTextColor(50, 50, 50);
        doc.setFontSize(10);
        doc.text(`${o.cli.name} (${o.cli.nif})`, 15, 92);
        doc.text(`${o.cli.addr}, ${o.cli.cp} ${o.cli.city}`, 15, 98);
        doc.text(`${o.veh.plate} | ${o.veh.brand}`, 110, 92);
        doc.text(`Km: ${o.veh.km}`, 110, 98);
        
        let y = 130;
        
        if (o.work && o.work.trim() !== '') {
            doc.setFillColor(219, 234, 254);
            const workLines = doc.splitTextToSize(o.work, 175);
            const workHeight = Math.max(18, workLines.length * 5 + 12);
            doc.roundedRect(10, y, 190, workHeight, 3, 3, 'F');
            doc.setTextColor(30, 64, 175);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text('TRABAJO A REALIZAR:', 15, y + 7);
            doc.setFont(undefined, 'normal');
            doc.setTextColor(30, 41, 59);
            doc.setFontSize(9);
            doc.text(workLines, 15, y + 14);
            y += workHeight + 5;
        }
        
        if (o.notes && o.notes.trim() !== '') {
            doc.setFillColor(254, 243, 199);
            const notesLines = doc.splitTextToSize(o.notes, 175);
            const notesHeight = Math.max(18, notesLines.length * 5 + 12);
            doc.roundedRect(10, y, 190, notesHeight, 3, 3, 'F');
            doc.setTextColor(146, 64, 14);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text('OBSERVACIONES:', 15, y + 7);
            doc.setFont(undefined, 'normal');
            doc.setTextColor(50, 50, 50);
            doc.setFontSize(9);
            doc.text(notesLines, 15, y + 14);
            y += notesHeight + 5;
        }
        
        if (type === 'factura') {
            // DESGLOSE COMPLETO DE TIEMPOS CON FECHAS
            if (o.timeLogs && o.timeLogs.length > 0) {
                doc.setFillColor(240, 253, 244);
                doc.roundedRect(10, y, 190, 10, 3, 3, 'F');
                doc.setTextColor(22, 101, 52);
                doc.setFontSize(10);
                doc.setFont(undefined, 'bold');
                doc.text('DESGLOSE DE TIEMPOS TRABAJADOS', 15, y + 7);
                y += 14;
                doc.setFont(undefined, 'normal');
                doc.setFontSize(9);
                doc.setTextColor(50, 50, 50);
                
                let totalHours = 0;
                o.timeLogs.forEach(log => {
                    if (y > 260) { doc.addPage(); y = 20; }
                    const s = new Date(log.start);
                    const e = new Date(log.end);
                    const hours = log.durationMs / 3600000;
                    totalHours += hours;
                    const h = Math.floor(hours);
                    const m = Math.round((hours - h) * 60);
                    const dateStr = s.toLocaleDateString('es-ES');
                    const startStr = s.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'});
                    const endStr = e.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'});
                    const manualTag = log.manual ? ' [Manual]' : '';
                    doc.text(`• ${dateStr}: ${startStr} - ${endStr} (${h}h ${m}min)${manualTag}`, 15, y);
                    y += 6;
                });
                
                doc.setFont(undefined, 'bold');
                doc.text(`TOTAL: ${Math.floor(totalHours)}h ${Math.round((totalHours%1)*60)}min × ${o.rate}€/h = ${o.totals.labor.toFixed(2)}€`, 15, y);
                y += 10;
            }
            
            doc.setFillColor(...color);
            doc.rect(10, y, 190, 10, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text('CONCEPTO', 15, y+7);
            doc.text('TOTAL', 185, y+7, {align:'right'});
            doc.setFont(undefined, 'normal');
            y += 15;
            doc.setTextColor(50, 50, 50);
            
            if (o.totals.labor > 0) {
                doc.text('Mano de Obra', 15, y);
                doc.text(o.totals.labor.toFixed(2)+' €', 185, y, {align:'right'});
                y += 10;
            }
            (o.mats || []).forEach(m => {
                if (y > 250) { doc.addPage(); y = 20; }
                doc.text(`${m.n} (${m.q}ud)`, 15, y);
                doc.text((m.q*m.p).toFixed(2)+' €', 185, y, {align:'right'});
                y += 10;
            });
            
            y += 5;
            doc.line(130, y, 200, y);
            y += 8;
            doc.text('Subtotal:', 130, y);
            doc.text((o.totals.subtotal||0).toFixed(2)+' €', 185, y, {align:'right'});
            y += 7;
            
            if (o.totals.discount > 0) {
                doc.setTextColor(234, 88, 12);
                doc.text(`Descuento (${o.discount}%):`, 130, y);
                doc.text(`-${o.totals.discount.toFixed(2)} €`, 185, y, {align:'right'});
                y += 7;
                doc.setTextColor(50, 50, 50);
            }
            
            doc.text('Base:', 130, y);
            doc.text(o.totals.base.toFixed(2)+' €', 185, y, {align:'right'});
            y += 7;
            doc.text('IVA (21%):', 130, y);
            doc.text(o.totals.iva.toFixed(2)+' €', 185, y, {align:'right'});
            y += 10;
            doc.setFillColor(...color);
            doc.rect(130, y-5, 70, 12, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(12);
            doc.setFont(undefined, 'bold');
            doc.text('TOTAL: ' + o.totals.total.toFixed(2)+' €', 165, y+3, {align:'right'});
        }
        
        if (o.sig) doc.addImage(o.sig, 'PNG', 120, 240, 60, 30);
        doc.save(`${type}_${o.veh.plate}.pdf`);
    }

    // ============================================
    // WHATSAPP
    // ============================================
    showWhatsAppTemplates() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const list = document.getElementById('wa-templates-list');
        list.innerHTML = (this.settings.templates || []).map((tpl) => {
            const text = tpl.text
                .replace(/{nombre}/g, o.cli.name)
                .replace(/{matricula}/g, o.veh.plate)
                .replace(/{total}/g, (o.totals?.total||0).toFixed(2))
                .replace(/{trabajo}/g, o.work || '');
            return `
                <div class="template-item">
                    <strong>${tpl.name}</strong>
                    <div class="tpl-text">${text}</div>
                    <button class="btn-outline" style="width:100%" onclick="app.sendWhatsAppWithText(\`${text.replace(/`/g, "'")}\`)">📤 Usar esta plantilla</button>
                </div>
            `;
        }).join('') || '<p style="color:#999">No hay plantillas. Crea una en Ajustes.</p>';
        document.getElementById('wa-custom').value = '';
        document.getElementById('modal-wa').classList.add('show');
    }

    sendWhatsAppWithText(text) {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        let p = o.cli.phone.replace(/\D/g, '');
        if (p.length === 9) p = '34' + p;
        if (!p) { alert('Falta teléfono'); return; }
        window.open(`https://wa.me/${p}?text=${encodeURIComponent(text)}`, '_blank');
        document.getElementById('modal-wa').classList.remove('show');
    }

    sendWhatsApp() {
        const custom = document.getElementById('wa-custom').value.trim();
        if (!custom) { alert('Escribe un mensaje o usa una plantilla'); return; }
        this.sendWhatsAppWithText(custom);
    }

    // ============================================
    // RESUMEN MENSUAL
    // ============================================
    renderSum() {
        const m = document.getElementById('sum-month').value;
        if (!m) return;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m) && o.status === 'completed');
        let t=0, b=0, i=0, profit=0, paid=0, pending=0;
        list.forEach(o => {
            t += o.totals?.total || 0;
            b += o.totals?.base || 0;
            i += o.totals?.iva || 0;
            profit += o.totals?.profit || 0;
            if (o.paid) paid += o.totals?.total || 0;
            else pending += o.totals?.total || 0;
        });
        document.getElementById('s-tot').innerText = t.toFixed(0)+'€';
        document.getElementById('s-base').innerText = b.toFixed(0)+'€';
        document.getElementById('s-iva').innerText = i.toFixed(0)+'€';
        document.getElementById('s-profit').innerText = profit.toFixed(0)+'€';
        document.getElementById('s-paid').innerText = paid.toFixed(0)+'€';
        document.getElementById('s-pending').innerText = pending.toFixed(0)+'€';
        
        document.getElementById('sum-list').innerHTML = list.map(o => {
            const icon = o.paid ? '✅' : '💳';
            return `<div class="simple-item ${o.paid?'':'unpaid'}" onclick="app.togglePaid(${o.id})">
                <span>${o.invoice} ${o.cli.name} ${icon}</span>
                <b>${(o.totals?.total||0).toFixed(2)}€</b>
            </div>`;
        }).join('');
    }

    async togglePaid(id) {
        const o = this.orders.find(x => x.id === id);
        if (!o) return;
        o.paid = !o.paid;
        await this.saveOrderToFirebase(o);
        this.renderSum();
    }

    csv() {
        const m = document.getElementById('sum-month').value;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m));
        let csv = 'Fecha,Factura,Cliente,NIF,Base,Descuento,IVA,Total,Beneficio,Pagado\n';
        list.forEach(o => {
            csv += `${o.createdAt.split('T')[0]},${o.invoice},"${o.cli.name}","${o.cli.nif}",${(o.totals?.base||0).toFixed(2)},${(o.totals?.discount||0).toFixed(2)},${(o.totals?.iva||0).toFixed(2)},${(o.totals?.total||0).toFixed(2)},${(o.totals?.profit||0).toFixed(2)},${o.paid?'Sí':'No'}\n`;
        });
        const blob = new Blob([csv], {type:'text/csv'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `resumen_${m}.csv`;
        a.click();
    }

    async exportZip() {
        const m = document.getElementById('sum-month').value;
        if (!m) return;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m) && o.status === 'completed');
        if (list.length === 0) { alert('No hay facturas en este mes'); return; }
        this.updateSync('syncing', 'Generando ZIP...');
        try {
            const zip = new JSZip();
            const originalId = this.currentId;
            for (const order of list) {
                this.currentId = order.id;
                const doc = new jsPDF();
                this.generatePdfContent(doc, order, 'factura');
                const pdfBlob = doc.output('blob');
                const fileName = `${order.invoice}_${order.veh.plate.replace(/\s/g,'')}.pdf`;
                zip.file(fileName, pdfBlob);
            }
            this.currentId = originalId;
            const zipBlob = await zip.generateAsync({type:'blob'});
            const a = document.createElement('a');
            a.href = URL.createObjectURL(zipBlob);
            a.download = `facturas_${m}.zip`;
            a.click();
            this.updateSync('synced', `✅ ${list.length} facturas exportadas`);
        } catch (e) {
            console.error(e);
            alert('Error al generar ZIP: ' + e.message);
            this.updateSync('offline', 'Error al exportar');
        }
    }

    generatePdfContent(doc, o, type) {
        const s = this.settings;
        const color = [37, 99, 235];
        doc.setFillColor(...color);
        doc.rect(0, 0, 210, 40, 'F');
        doc.setTextColor(255, 255, 255);
        if (s.logo) { try { doc.addImage(s.logo, 'JPEG', 10, 5, 30, 30); } catch(e){} }
        doc.setFontSize(20);
        doc.text(s.name || 'TALLER', 50, 20);
        doc.setFontSize(10);
        doc.text(`${s.addr || ''} | NIF: ${s.nif || ''}`, 50, 28);
        doc.setTextColor(50, 50, 50);
        doc.setFontSize(16);
        doc.text(`FACTURA ${o.invoice}`, 105, 60, {align:'center'});
        doc.setFontSize(10);
        doc.setTextColor(100, 100, 100);
        doc.text(`Fecha: ${new Date(o.createdAt).toLocaleDateString()}`, 105, 66, {align:'center'});
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(10, 75, 190, 35, 3, 3, 'F');
        doc.setTextColor(50, 50, 50);
        doc.setFontSize(10);
        doc.text(`${o.cli.name} (${o.cli.nif})`, 15, 85);
        doc.text(`${o.cli.addr}, ${o.cli.cp} ${o.cli.city}`, 15, 92);
        doc.text(`${o.veh.plate} | ${o.veh.brand}`, 15, 99);
        let y = 120;
        doc.setFillColor(...color);
        doc.rect(10, y, 190, 10, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text('CONCEPTO', 15, y+7);
        doc.text('TOTAL', 185, y+7, {align:'right'});
        y += 15;
        doc.setTextColor(50, 50, 50);
        if (o.totals.labor > 0) {
            doc.text('Mano de Obra', 15, y);
            doc.text(o.totals.labor.toFixed(2)+' €', 185, y, {align:'right'});
            y += 10;
        }
        (o.mats || []).forEach(m => {
            doc.text(`${m.n} (${m.q}ud)`, 15, y);
            doc.text((m.q*m.p).toFixed(2)+' €', 185, y, {align:'right'});
            y += 10;
        });
        y += 10;
        doc.text('Base:', 130, y);
        doc.text(o.totals.base.toFixed(2)+' €', 185, y, {align:'right'});
        y += 7;
        doc.text('IVA:', 130, y);
        doc.text(o.totals.iva.toFixed(2)+' €', 185, y, {align:'right'});
        y += 10;
        doc.setFillColor(...color);
        doc.rect(130, y-5, 70, 12, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text('TOTAL: ' + o.totals.total.toFixed(2)+' €', 165, y+3, {align:'right'});
    }

    // ============================================
    // RESUMEN ANUAL
    // ============================================
    renderAnnual() {
        const year = parseInt(document.getElementById('annual-year').value) || new Date().getFullYear();
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(year) && o.status === 'completed');
        let total=0, profit=0;
        const clientsMap = {};
        const materialsMap = {};
        const calendarMap = {};
        list.forEach(o => {
            total += o.totals?.total || 0;
            profit += o.totals?.profit || 0;
            const clientName = o.cli.name;
            clientsMap[clientName] = (clientsMap[clientName] || 0) + (o.totals?.total || 0);
            (o.mats || []).forEach(m => {
                materialsMap[m.n] = (materialsMap[m.n] || 0) + (m.q * 1);
            });
            const date = new Date(o.createdAt);
            const dayKey = `${date.getMonth()}-${date.getDate()}`;
            calendarMap[dayKey] = (calendarMap[dayKey] || 0) + 1;
        });
        const avg = list.length > 0 ? total / list.length : 0;
        document.getElementById('a-tot').innerText = total.toFixed(0)+'€';
        document.getElementById('a-profit').innerText = profit.toFixed(0)+'€';
        document.getElementById('a-count').innerText = list.length;
        document.getElementById('a-avg').innerText = avg.toFixed(0)+'€';
        const topClients = Object.entries(clientsMap).sort((a,b) => b[1]-a[1]).slice(0,5);
        document.getElementById('a-top-clients').innerHTML = topClients.length > 0 ?
            topClients.map(([name, amount], i) => 
                `<div class="top-item"><span><span class="rank">#${i+1}</span>${name}</span><strong>${amount.toFixed(0)}€</strong></div>`
            ).join('') : '<p style="color:#999">Sin datos</p>';
        const topMats = Object.entries(materialsMap).sort((a,b) => b[1]-a[1]).slice(0,5);
        document.getElementById('a-top-materials').innerHTML = topMats.length > 0 ?
            topMats.map(([name, qty], i) => 
                `<div class="top-item"><span><span class="rank">#${i+1}</span>${name}</span><strong>${qty} uds</strong></div>`
            ).join('') : '<p style="color:#999">Sin datos</p>';
        this.renderCalendar(year, calendarMap);
    }

    renderCalendar(year, calendarMap) {
        const cal = document.getElementById('a-calendar');
        cal.innerHTML = '';
        const days = ['L','M','X','J','V','S','D'];
        days.forEach(d => {
            const div = document.createElement('div');
            div.className = 'cal-day header';
            div.innerText = d;
            cal.appendChild(div);
        });
        for (let month = 0; month < 12; month++) {
            const daysInMonth = new Date(year, month+1, 0).getDate();
            for (let day = 1; day <= daysInMonth; day++) {
                const key = `${month}-${day}`;
                const count = calendarMap[key] || 0;
                const div = document.createElement('div');
                div.className = 'cal-day';
                if (count > 0) div.classList.add('has-order');
                if (count > 3) div.classList.add('many-orders');
                div.innerText = day;
                div.title = count > 0 ? `${count} orden(es)` : '';
                cal.appendChild(div);
            }
        }
    }

    // ============================================
    // AJUSTES
    // ============================================
    loadSettingsUI() {
        const s = this.settings;
        ['name','nif','addr','phone','email'].forEach(k => {
            const el = document.getElementById(`set-${k}`);
            if (el) el.value = s[k] || '';
        });
        if (s.logo) {
            const prev = document.getElementById('logo-prev');
            if (prev) { prev.src = s.logo; prev.style.display = 'inline-block'; }
        }
        this.renderSetCat();
        this.renderTemplates();
    }

    upLogo(input) {
        if (input.files && input.files[0]) {
            const r = new FileReader();
            r.onload = e => {
                this.settings.logo = e.target.result;
                const prev = document.getElementById('logo-prev');
                if (prev) { prev.src = e.target.result; prev.style.display = 'inline-block'; }
            };
            r.readAsDataURL(input.files[0]);
        }
    }

    async saveSet() {
        ['name','nif','addr','phone','email'].forEach(k => {
            const el = document.getElementById(`set-${k}`);
            if (el) this.settings[k] = el.value;
        });
        await this.saveSettingsToFirebase();
        this.updateSync('synced', '✅ Configuración guardada');
    }

    renderSetCat() {
        const list = document.getElementById('set-cat-list');
        if (!list) return;
        list.innerHTML = (this.settings.catalog || []).map((c,i) =>
            `<div class="cat-edit-item">
                <span><strong>${c.n}</strong></span>
                <span style="color:var(--primary)">${c.p}€</span>
                <span style="color:var(--text-light); font-size:11px">C:${c.c||0}€</span>
                <button class="btn-clear" onclick="app.delCat(${i})">×</button>
            </div>`
        ).join('');
    }

    async addCat() {
        const n = document.getElementById('new-cat-n').value;
        const p = parseFloat(document.getElementById('new-cat-p').value);
        const c = parseFloat(document.getElementById('new-cat-c').value) || 0;
        if (n && p) {
            if (!this.settings.catalog) this.settings.catalog = [];
            this.settings.catalog.push({n, p, c});
            await this.saveSettingsToFirebase();
            this.renderSetCat();
            this.renderCatalogBtns();
            document.getElementById('new-cat-n').value = '';
            document.getElementById('new-cat-p').value = '';
            document.getElementById('new-cat-c').value = '';
            this.updateSync('synced', '✅ Concepto añadido');
        }
    }

    async delCat(i) {
        this.settings.catalog.splice(i, 1);
        await this.saveSettingsToFirebase();
        this.renderSetCat();
        this.renderCatalogBtns();
    }

    renderTemplates() {
        const list = document.getElementById('set-templates-list');
        if (!list) return;
        list.innerHTML = (this.settings.templates || []).map((t,i) =>
            `<div class="template-item">
                <strong>${t.name}</strong>
                <div class="tpl-text">${t.text}</div>
                <div class="tpl-actions">
                    <button class="btn-clear" onclick="app.delTemplate(${i})">🗑️ Eliminar</button>
                </div>
            </div>`
        ).join('');
    }

    async addTemplate() {
        const name = document.getElementById('new-tpl-name').value.trim();
        const text = document.getElementById('new-tpl-text').value.trim();
        if (name && text) {
            if (!this.settings.templates) this.settings.templates = [];
            this.settings.templates.push({name, text});
            await this.saveSettingsToFirebase();
            this.renderTemplates();
            document.getElementById('new-tpl-name').value = '';
            document.getElementById('new-tpl-text').value = '';
            this.updateSync('synced', '✅ Plantilla añadida');
        }
    }

    async delTemplate(i) {
        this.settings.templates.splice(i, 1);
        await this.saveSettingsToFirebase();
        this.renderTemplates();
    }

    async backup() {
        const data = JSON.stringify({
            orders: this.orders,
            settings: this.settings,
            date: new Date().toISOString()
        });
        const blob = new Blob([data], {type:'application/json'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `backup_${new Date().toISOString().split('T')[0]}.json`;
        a.click();
    }

    async restore(input) {
        if (!input.files[0]) return;
        if (!confirm('¿Restaurar copia? Se sobrescribirán los datos.')) return;
        const r = new FileReader();
        r.onload = async (e) => {
            try {
                const d = JSON.parse(e.target.result);
                if (firebaseReady && db) {
                    const snap = await db.collection('orders').get();
                    const batch = db.batch();
                    snap.docs.forEach(doc => batch.delete(doc.ref));
                    await batch.commit();
                    for (const order of (d.orders || [])) {
                        const data = { ...order };
                        const id = data.id;
                        delete data.id;
                        await db.collection('orders').doc(id.toString()).set(data);
                    }
                    if (d.settings) await db.collection('settings').doc('main').set(d.settings);
                } else {
                    this.orders = d.orders || [];
                    this.settings = d.settings || this.settings;
                    this.saveToLocalStorage();
                }
                alert('✅ Restaurado');
                location.reload();
            } catch (err) { alert('Error: ' + err.message); }
        };
        r.readAsText(input.files[0]);
    }
}

const app = new App();
app.init().then(() => console.log('✅ App lista')).catch(e => console.error('❌', e));

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' })
            .then(r => console.log('✅ SW:', r.scope))
            .catch(e => console.error('❌ SW:', e));
    });
}