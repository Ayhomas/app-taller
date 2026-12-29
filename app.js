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
    console.log('✅ Firebase inicializado');
} catch (err) {
    console.error('❌ Firebase error:', err.message);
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
                {name:'Vehículo listo', text:'Hola {nombre}, tu {matricula} ya está listo. Total: {total}€.'},
                {name:'Presupuesto', text:'Hola {nombre}, presupuesto para {matricula}: {total}€. ¿Aprobamos?'},
                {name:'Aprobación necesaria', text:'Hola {nombre}, necesitamos aprobación para {matricula}. Llámanos.'}
            ]
        };
        this.currentId = null;
        this.tempPhotos = [];
        this.recognition = null;
        this.userId = 'user_' + Date.now();
        this.canvasNew = null;
        this.ctxNew = null;
        this.runningTimer = null;
        this.MAX_PHOTOS = 5;
        this.editingOrderId = null;
        this.autoSaveTimeout = null;
    }

    async init() {
        try {
            this.loadFromLocalStorage();
            if (firebaseReady && db) {
                try {
                    await this.loadFromFirebase();
                    this.setupRealtimeListeners();
                } catch (err) {
                    console.warn('⚠️ Firebase no disponible:', err.message);
                }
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
            
            const manualStart = document.getElementById('manual-start');
            const manualEnd = document.getElementById('manual-end');
            if (manualStart) manualStart.addEventListener('change', () => this.updateManualPreview());
            if (manualEnd) manualEnd.addEventListener('change', () => this.updateManualPreview());
            
            this.checkRunningTimers();
            this.updateSync('synced', 'Listo ✓');
        } catch (err) {
            console.error('❌ Error init:', err);
        }
    }

    checkRunningTimers() {
        const runningOrder = this.orders.find(o => o.runningSince);
        if (runningOrder && document.getElementById('screen-detail').classList.contains('active')) {
            this.updateRunningIndicator(runningOrder);
        }
    }

    loadFromLocalStorage() {
        try {
            const o = localStorage.getItem('taller_orders');
            if (o) this.orders = JSON.parse(o);
            const s = localStorage.getItem('taller_settings');
            if (s) this.settings = {...this.settings, ...JSON.parse(s)};
        } catch (e) { console.error('Error localStorage:', e); }
    }

    saveToLocalStorage() {
        try {
            localStorage.setItem('taller_orders', JSON.stringify(this.orders));
            localStorage.setItem('taller_settings', JSON.stringify(this.settings));
            return true;
        } catch (e) { 
            console.error('Error guardando:', e);
            if (e.name === 'QuotaExceededError') alert('⚠️ Almacenamiento lleno.');
            return false;
        }
    }

    async loadFromFirebase() {
        if (!firebaseReady || !db) return;
        const snap = await db.collection('orders').get();
        const firebaseOrders = snap.docs.map(d => ({ id: parseInt(d.id), ...d.data() }));
        firebaseOrders.forEach(fo => {
            const idx = this.orders.findIndex(o => o.id === fo.id);
            if (idx >= 0) this.orders[idx] = fo;
            else this.orders.push(fo);
        });
        const sDoc = await db.collection('settings').doc('main').get();
        if (sDoc.exists) this.settings = {...this.settings, ...sDoc.data()};
        else await this.saveSettingsToFirebase();
        this.saveToLocalStorage();
    }

    setupRealtimeListeners() {
        if (!firebaseReady || !db) return;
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
            if (document.getElementById('screen-detail').classList.contains('active') && this.currentId) {
                const o = this.orders.find(x => x.id === this.currentId);
                if (o) {
                    this.renderTimeLogs(o.timeLogs);
                    this.updateRunningIndicator(o);
                }
            }
            this.updateSync('synced', 'Sincronizado ✓');
        }, (err) => {
            console.error('❌ Listener error:', err.message);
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
            } catch (e) { console.warn('⚠️ Contador Firebase falló:', e.message); }
        }
        const yearOrders = this.orders.filter(o => {
            if (!o.invoice) return false;
            const match = o.invoice.match(/FAC-(\d+)-\d+/);
            return match && parseInt(match[1]) === year;
        });
        return `FAC-${year}-${String(yearOrders.length + 1).padStart(3,'0')}`;
    }

    async saveOrderToFirebase(order) {
        this.saveToLocalStorage();
        if (!firebaseReady || !db) return true;
        const data = { ...order };
        const id = data.id;
        delete data.id;
        data.lastModified = new Date().toISOString();
        data.modifiedBy = this.userId;
        try {
            this.updateSync('syncing', 'Sincronizando...');
            await db.collection('orders').doc(id.toString()).set(data);
            this.updateSync('synced', '✓ Sincronizado');
            return true;
        } catch (e) {
            console.error('❌ Error Firebase:', e.message);
            this.updateSync('offline', 'Guardado local');
            return false;
        }
    }

    async saveSettingsToFirebase() {
        this.saveToLocalStorage();
        if (!firebaseReady || !db) return true;
        try {
            await db.collection('settings').doc('main').set(this.settings);
            return true;
        } catch (e) {
            console.error('Error settings:', e.message);
            return false;
        }
    }

    // ✅ CORREGIDO: Canvas con DPI correcto sin romper la firma
    setupSignature() {
        if (!this.canvasNew || !this.ctxNew) return;
        const canvas = this.canvasNew;
        const ctx = this.ctxNew;
        
        // ✅ CORRECCIÓN: Usar devicePixelRatio pero con tamaño razonable
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        
        // Limitar a máximo 2x para no hacer la firma gigante
        const scale = Math.min(dpr, 2);
        
        canvas.width = rect.width * scale;
        canvas.height = rect.height * scale;
        ctx.scale(scale, scale);
        
        // Guardar el factor de escala para usarlo al exportar
        this.signatureScale = scale;
        
        let drawing = false;
        ctx.lineWidth = 2; 
        ctx.lineCap = 'round'; 
        ctx.strokeStyle = '#000';
        
        const getPos = (e) => {
            const r = canvas.getBoundingClientRect();
            const cx = e.touches ? e.touches[0].clientX : e.clientX;
            const cy = e.touches ? e.touches[0].clientY : e.clientY;
            return { x: cx - r.left, y: cy - r.top };
        };
        
        const start = (e) => { 
            if (e.type === 'touchstart') e.preventDefault(); 
            drawing = true; 
            const {x,y} = getPos(e); 
            ctx.beginPath(); 
            ctx.moveTo(x, y); 
        };
        const draw = (e) => { 
            if (!drawing) return; 
            if (e.type === 'touchmove') e.preventDefault(); 
            const {x,y} = getPos(e); 
            ctx.lineTo(x, y); 
            ctx.stroke(); 
        };
        const end = () => { drawing = false; };
        
        canvas.onmousedown = start;
        canvas.onmousemove = draw;
        canvas.onmouseup = end;
        canvas.onmouseout = end;
        canvas.ontouchstart = start;
        canvas.ontouchmove = draw;
        canvas.ontouchend = end;
    }

    clearSig() {
        if (this.ctxNew && this.canvasNew) {
            this.ctxNew.clearRect(0, 0, this.canvasNew.width, this.canvasNew.height);
        }
    }

    loadSigToCanvas(dataUrl) {
        if (!this.ctxNew || !this.canvasNew || !dataUrl) return;
        const img = new Image();
        img.onload = () => {
            const canvas = this.canvasNew;
            const ctx = this.ctxNew;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            
            // ✅ CORRECCIÓN: Dibujar respetando el scale del canvas
            const scale = this.signatureScale || 1;
            const rect = canvas.getBoundingClientRect();
            ctx.drawImage(img, 0, 0, rect.width, rect.height);
        };
        img.src = dataUrl;
    }

    // ✅ CORREGIDO: Exportar firma con tamaño razonable para Firebase
    exportSignature() {
        if (!this.canvasNew) return '';
        try {
            // Crear canvas temporal con tamaño fijo para no saturar Firebase
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = 400;
            tempCanvas.height = 150;
            const tempCtx = tempCanvas.getContext('2d');
            
            // Escalar la firma al tamaño estándar
            tempCtx.drawImage(this.canvasNew, 0, 0, 400, 150);
            
            // Exportar con calidad reducida para ahorrar espacio
            return tempCanvas.toDataURL('image/jpeg', 0.7);
        } catch (e) {
            console.error('Error exportando firma:', e);
            return '';
        }
    }

    validateNIF(input) {
        const value = input.value.toUpperCase().trim();
        const errorDiv = document.getElementById('nif-error');
        if (!value) { if (errorDiv) errorDiv.style.display = 'none'; return true; }
        const dniRegex = /^[0-9]{8}[A-Z]$/;
        const nieRegex = /^[XYZ][0-9]{7}[A-Z]$/;
        const cifRegex = /^[ABCDEFGHJKLMNPQRSUVW][0-9]{7}[0-9A-J]$/;
        let valid = false;
        if (dniRegex.test(value)) {
            const dniLetters = "TRWAGMYFPDXBNJZSQVHLCKE";
            const number = parseInt(value.substring(0, 8));
            const letter = value.substring(8);
            valid = dniLetters[number % 23] === letter;
        } else if (nieRegex.test(value)) {
            const nieMap = {X:'0', Y:'1', Z:'2'};
            const nieLetters = "TRWAGMYFPDXBNJZSQVHLCKE";
            const number = parseInt(nieMap[value[0]] + value.substring(1, 8));
            const letter = value.substring(8);
            valid = nieLetters[number % 23] === letter;
        } else if (cifRegex.test(value)) {
            valid = true;
        }
        if (errorDiv) errorDiv.style.display = valid ? 'none' : 'block';
        return valid;
    }

    nav(screen) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        const target = document.getElementById(`screen-${screen}`);
        if (target) target.classList.add('active');
        window.scrollTo(0, 0);
        if (screen === 'main') this.renderList();
        if (screen === 'summary') this.renderSum();
        if (screen === 'annual') this.renderAnnual();
    }

    // ✅ CORREGIDO: Empty states mejorados con distinción búsqueda/lista vacía
    renderList(filter = '') {
        const act = document.getElementById('list-active');
        const done = document.getElementById('list-done');
        if (!act || !done) return;
        act.innerHTML = ''; done.innerHTML = '';
        
        const f = this.orders.filter(o => {
            if (!filter) return true;
            const search = filter.toLowerCase();
            const name = o.cli && o.cli.name && o.cli.name.toLowerCase().includes(search);
            const plate = o.veh && o.veh.plate && o.veh.plate.toLowerCase().includes(search);
            const invoice = o.invoice && o.invoice.toLowerCase().includes(search);
            const work = o.work && o.work.toLowerCase().includes(search);
            const notes = o.notes && o.notes.toLowerCase().includes(search);
            return name || plate || invoice || work || notes;
        }).sort((a,b) => {
            if (a.urgent && !b.urgent) return -1;
            if (!a.urgent && b.urgent) return 1;
            return b.id - a.id;
        });

        const count = document.getElementById('count-active');
        if (count) count.innerText = this.orders.filter(o => o.status === 'active').length;

        const activeOrders = f.filter(o => o.status === 'active');
        const doneOrders = f.filter(o => o.status !== 'active');
        const isSearching = filter.trim() !== '';

        // ✅ CORRECCIÓN: Diferenciar "lista vacía" de "sin resultados de búsqueda"
        if (activeOrders.length === 0) {
            if (isSearching) {
                act.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🔍</div><div class="empty-state-text">Sin resultados</div><div class="empty-state-sub">Prueba con otro término</div></div>`;
            } else {
                act.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📭</div><div class="empty-state-text">No hay órdenes activas</div><div class="empty-state-sub">Pulsa "Nueva Orden" para empezar</div></div>`;
            }
        } else {
            activeOrders.forEach(o => {
                const div = document.createElement('div');
                div.className = 'order-card' + (o.urgent ? ' urgent' : '');
                const workPreview = (o.work||'').substring(0,40);
                div.innerHTML = `<h4>${o.veh.plate} ${o.urgent ? '⚡' : ''}</h4><p><strong>${o.cli.name}</strong> • ${workPreview}${workPreview.length >= 40 ? '...' : ''}</p>`;
                div.onclick = () => this.openDetail(o.id);
                act.appendChild(div);
            });
        }

        if (doneOrders.length === 0) {
            if (isSearching) {
                done.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🔍</div><div class="empty-state-text">Sin resultados</div></div>`;
            } else {
                done.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📂</div><div class="empty-state-text">El historial está vacío</div><div class="empty-state-sub">Las órdenes finalizadas aparecerán aquí</div></div>`;
            }
        } else {
            doneOrders.forEach(o => {
                const div = document.createElement('div');
                div.className = 'simple-item' + (o.paid ? '' : ' unpaid') + (o.urgent ? ' urgent' : '');
                const icon = o.paid ? '✅' : '💳';
                div.innerHTML = `<span><strong>${o.veh.plate}</strong> ${o.cli.name} ${icon}</span> <span style="color:var(--success); font-weight:bold">${(o.totals?.total||0).toFixed(0)}€</span>`;
                div.onclick = () => this.openDetail(o.id);
                done.appendChild(div);
            });
        }
    }

    search() { this.renderList(document.getElementById('searchInput').value); }

    cancelForm() {
        if (this.editingOrderId) {
            const orderId = this.editingOrderId;
            this.editingOrderId = null;
            this.openDetail(orderId);
        } else {
            this.nav('main');
        }
    }

    filterCatalog() {
        const search = document.getElementById('catalog-search').value.toLowerCase().trim();
        const c = document.getElementById('cat-btns');
        if (!c) return;
        c.innerHTML = '';
        const catalog = this.settings.catalog || [];
        const filtered = search ? catalog.filter(item => item.n.toLowerCase().includes(search)) : catalog;
        filtered.forEach(item => {
            const b = document.createElement('div');
            b.className = 'chip';
            b.innerText = `${item.n} (${item.p}€)`;
            b.onclick = () => this.addFromCat(item);
            c.appendChild(b);
        });
        if (filtered.length === 0 && search) {
            c.innerHTML = '<p style="color:var(--text-muted); font-size:12px; padding:8px">Sin resultados</p>';
        }
    }

    editOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        
        if (o.status === 'completed') {
            alert('⚠️ No se puede editar una orden ya finalizada/facturada.\n\nSi necesitas modificarla, primero pulsa "🔄 Reabrir" para volver a estado activo.');
            return;
        }
        
        this.editingOrderId = o.id;
        document.getElementById('form-title').innerText = `✏️ Editar ${o.invoice}`;
        document.getElementById('form-submit-btn').innerText = '💾 Guardar Cambios';
        document.getElementById('edit-banner').classList.add('show');
        
        document.getElementById('f-plate').value = o.veh.plate || '';
        document.getElementById('f-brand').value = o.veh.brand || '';
        document.getElementById('f-km').value = o.veh.km || '';
        document.getElementById('f-name').value = o.cli.name || '';
        document.getElementById('f-nif').value = o.cli.nif || '';
        document.getElementById('f-phone').value = o.cli.phone || '';
        document.getElementById('f-addr').value = o.cli.addr || '';
        document.getElementById('f-city').value = o.cli.city || '';
        document.getElementById('f-cp').value = o.cli.cp || '';
        document.getElementById('f-prov').value = o.cli.prov || '';
        document.getElementById('f-urgent').checked = o.urgent || false;
        document.getElementById('f-work').value = o.work || '';
        document.getElementById('f-notes').value = o.notes || '';
        document.getElementById('f-safe').checked = o.safe !== false;
        
        this.tempPhotos = [...(o.photos || [])];
        this.renderTempPhotos();
        
        if (o.sig) this.loadSigToCanvas(o.sig);
        else this.clearSig();
        
        const hist = document.getElementById('hist-msg');
        if (hist) hist.style.display = 'none';
        const dup = document.getElementById('dup-msg');
        if (dup) dup.style.display = 'none';
        const nifErr = document.getElementById('nif-error');
        if (nifErr) nifErr.style.display = 'none';
        
        this.nav('form');
    }

    newOrder() {
        this.editingOrderId = null;
        document.getElementById('form-title').innerText = 'Nueva Reparación';
        document.getElementById('form-submit-btn').innerText = 'Crear Orden';
        document.getElementById('edit-banner').classList.remove('show');
        
        const form = document.getElementById('form-new');
        if (form) form.reset();
        const hist = document.getElementById('hist-msg');
        if (hist) hist.style.display = 'none';
        const dup = document.getElementById('dup-msg');
        if (dup) dup.style.display = 'none';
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
            const plate = document.getElementById('f-plate').value.trim();
            const brand = document.getElementById('f-brand').value.trim();
            const name = document.getElementById('f-name').value.trim();
            const nif = document.getElementById('f-nif').value.trim();
            const phone = document.getElementById('f-phone').value.trim();
            const work = document.getElementById('f-work').value.trim();
            
            if (!plate || !brand || !name || !nif || !phone || !work) {
                alert('⚠️ Rellena todos los campos obligatorios (*)');
                return;
            }
            
            if (this.editingOrderId) {
                const o = this.orders.find(x => x.id === this.editingOrderId);
                if (!o) {
                    alert('❌ Orden no encontrada');
                    this.editingOrderId = null;
                    this.nav('main');
                    return;
                }
                
                const dupMsg = document.getElementById('dup-msg');
                const existingActive = this.orders.find(x => 
                    x.id !== o.id && 
                    x.status === 'active' && 
                    x.veh && x.veh.plate === plate.toUpperCase()
                );
                if (existingActive) {
                    if (dupMsg) dupMsg.style.display = 'block';
                    if (!confirm(`⚠️ Ya existe otra orden activa con la matrícula ${plate.toUpperCase()}.\n\n¿Continuar de todos modos?`)) {
                        return;
                    }
                } else {
                    if (dupMsg) dupMsg.style.display = 'none';
                }
                
                o.veh = { plate: plate.toUpperCase(), brand: brand, km: document.getElementById('f-km').value || 0 };
                o.cli = {
                    name: name, nif: nif,
                    addr: document.getElementById('f-addr').value,
                    city: document.getElementById('f-city').value,
                    prov: document.getElementById('f-prov').value,
                    cp: document.getElementById('f-cp').value,
                    phone: phone
                };
                o.urgent = document.getElementById('f-urgent').checked;
                o.work = work;
                o.notes = document.getElementById('f-notes').value;
                o.photos = this.tempPhotos;
                // ✅ CORRECCIÓN: Usar exportSignature() para tamaño controlado
                o.sig = this.exportSignature();
                o.safe = document.getElementById('f-safe').checked;
                
                this.saveToLocalStorage();
                this.saveOrderToFirebase(o);
                
                const editedId = this.editingOrderId;
                this.editingOrderId = null;
                document.getElementById('edit-banner').classList.remove('show');
                
                this.updateSync('synced', '✅ Orden actualizada');
                this.openDetail(editedId);
                return;
            }
            
            const existingActive = this.orders.find(x => 
                x.status === 'active' && 
                x.veh && x.veh.plate === plate.toUpperCase()
            );
            if (existingActive) {
                const dupMsg = document.getElementById('dup-msg');
                if (dupMsg) dupMsg.style.display = 'block';
                if (!confirm(`⚠️ Ya existe una orden activa con la matrícula ${plate.toUpperCase()}.\n\n¿Continuar de todos modos?`)) {
                    return;
                }
            }
            
            const id = Date.now();
            const invoice = await this.getNextInvoiceNumber();
            if (!invoice) {
                alert('❌ Error generando número de factura');
                return;
            }
            
            const order = {
                id: id, invoice: invoice, createdAt: new Date().toISOString(),
                status: 'active', paid: false, urgent: document.getElementById('f-urgent').checked,
                veh: { plate: plate.toUpperCase(), brand: brand, km: document.getElementById('f-km').value || 0 },
                cli: {
                    name: name, nif: nif,
                    addr: document.getElementById('f-addr').value,
                    city: document.getElementById('f-city').value,
                    prov: document.getElementById('f-prov').value,
                    cp: document.getElementById('f-cp').value,
                    phone: phone
                },
                work: work, notes: document.getElementById('f-notes').value,
                photos: this.tempPhotos, timeLogs: [], rate: 0, discount: 0, mats: [],
                totals: { labor:0, mat:0, subtotal:0, discount:0, base:0, iva:0, total:0, profit:0 },
                // ✅ CORRECCIÓN: Usar exportSignature() para tamaño controlado
                sig: this.exportSignature(),
                safe: document.getElementById('f-safe').checked
            };
            
            this.orders.push(order);
            this.saveToLocalStorage();
            this.saveOrderToFirebase(order).catch(err => {
                console.warn('⚠️ No se pudo sincronizar:', err.message);
            });
            
            this.updateSync('synced', '✅ Orden creada');
            
            this.currentId = id;
            this.openDetail(id);
            
        } catch (err) {
            console.error('❌ Error:', err);
            alert('Error: ' + err.message);
        }
    }

    openDetail(id) {
        this.currentId = id;
        const o = this.orders.find(x => x.id === id);
        if (!o) { alert('❌ Orden no encontrada'); this.nav('main'); return; }

        const el = (sel) => document.getElementById(sel);
        el('d-id').innerText = o.invoice;
        
        const kmText = (o.veh.km && o.veh.km > 0) ? `${o.veh.km}km` : '-';
        el('d-veh').innerText = `${o.veh.plate} | ${o.veh.brand} (${kmText})`;
        el('d-loc').innerText = `${o.cli.city||''} ${o.cli.prov ? '('+o.cli.prov+')' : ''} ${o.cli.cp||''}`.trim() || 'Sin ubicación';
        el('d-cli').innerText = o.cli.name;
        el('d-phone').innerText = o.cli.phone || 'Sin teléfono';
        
        const btnFinish = el('btn-finish');
        const btnReopen = el('btn-reopen');
        const btnEdit = el('btn-edit');
        const btnDelete = el('btn-delete');
        const deleteBar = el('delete-bar');
        
        if (o.status === 'active') {
            btnFinish.style.display = 'block';
            btnReopen.style.display = 'none';
            btnEdit.style.display = 'block';
            btnEdit.disabled = false;
            btnEdit.textContent = '✏️ Editar';
            deleteBar.style.display = 'flex';
            btnDelete.disabled = false;
            btnDelete.textContent = '🗑️ Eliminar Orden';
        } else {
            btnFinish.style.display = 'none';
            btnReopen.style.display = 'block';
            btnEdit.style.display = 'block';
            btnEdit.disabled = true;
            btnEdit.textContent = '🔒 Finalizada';
            deleteBar.style.display = 'none';
        }
        
        el('d-urgent').checked = o.urgent || false;
        el('d-rate').value = o.rate || 0;
        el('d-discount').value = o.discount || 0;
        
        const notesField = el('d-notes');
        if (notesField) notesField.value = o.notes || '';

        const photosCard = el('card-photos');
        const photosDiv = el('detail-photos');
        if (o.photos && o.photos.length > 0) {
            photosCard.style.display = 'block';
            photosDiv.innerHTML = o.photos.map(p =>
                `<div class="photo-thumb"><img src="${p}" onclick="app.showPhoto('${p.replace(/'/g, "\\'")}')"></div>`
            ).join('');
        } else {
            photosCard.style.display = 'none';
        }

        this.renderTimeLogs(o.timeLogs);
        this.updateRunningIndicator(o);
        
        const mList = el('mat-list');
        mList.innerHTML = '';
        (o.mats || []).forEach(m => this.addMatRow(m.n, m.q, m.p, m.c));
        
        this.calcCosts();
        this.nav('detail');
    }

    showPhoto(src) {
        document.getElementById('modal-photo-img').src = src;
        document.getElementById('modal-photo').classList.add('show');
    }

    async startTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.runningSince) { alert('⚠️ Ya hay un temporizador en curso.'); return; }
        o.runningSince = new Date().toISOString();
        if (!o.timeLogs) o.timeLogs = [];
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        document.getElementById('btn-start').style.display = 'none';
        document.getElementById('btn-stop').style.display = 'flex';
        this.updateRunningIndicator(o);
        this.updateSync('synced', '▶️ Temporizador iniciado');
    }

    async stopTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o || !o.runningSince) return;
        const start = new Date(o.runningSince);
        const end = new Date();
        const log = { id: Date.now(), start: start.toISOString(), end: end.toISOString(), durationMs: end - start, manual: false, note: '' };
        if (!o.timeLogs) o.timeLogs = [];
        o.timeLogs.push(log);
        delete o.runningSince;
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        document.getElementById('btn-start').style.display = 'flex';
        document.getElementById('btn-stop').style.display = 'none';
        this.updateRunningIndicator(o);
        this.renderTimeLogs(o.timeLogs);
        this.calcCosts();
        this.updateSync('synced', '⏹️ Periodo guardado');
    }

    updateRunningIndicator(o) {
        const indicator = document.getElementById('running-indicator');
        const sinceEl = document.getElementById('running-since');
        const btnStart = document.getElementById('btn-start');
        const btnStop = document.getElementById('btn-stop');
        if (!indicator || !sinceEl) return;
        if (this.runningTimer) { clearInterval(this.runningTimer); this.runningTimer = null; }
        if (o && o.runningSince) {
            indicator.style.display = 'flex';
            if (btnStart) btnStart.style.display = 'none';
            if (btnStop) btnStop.style.display = 'flex';
            const startDate = new Date(o.runningSince);
            const updateDisplay = () => {
                const now = new Date();
                const diffMs = now - startDate;
                const hours = Math.floor(diffMs / 3600000);
                const mins = Math.floor((diffMs % 3600000) / 60000);
                const secs = Math.floor((diffMs % 60000) / 1000);
                sinceEl.innerHTML = `Iniciado: ${startDate.toLocaleDateString('es-ES')} a las ${startDate.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}<br><strong style="font-size:16px">${String(hours).padStart(2,'0')}:${String(mins).padStart(2,'0')}:${String(secs).padStart(2,'0')}</strong>`;
            };
            updateDisplay();
            this.runningTimer = setInterval(updateDisplay, 1000);
        } else {
            indicator.style.display = 'none';
            if (btnStart) btnStart.style.display = 'flex';
            if (btnStop) btnStop.style.display = 'none';
        }
    }

    showManualTimeModal() {
        const now = new Date();
        const today9 = new Date(now); today9.setHours(9, 0, 0, 0);
        const today10 = new Date(now); today10.setHours(10, 0, 0, 0);
        const manualStart = document.getElementById('manual-start');
        const manualEnd = document.getElementById('manual-end');
        const manualNote = document.getElementById('manual-note');
        const toLocalISO = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        manualStart.value = toLocalISO(today9);
        manualEnd.value = toLocalISO(today10);
        manualNote.value = '';
        this.updateManualPreview();
        document.getElementById('modal-manual-time').classList.add('show');
    }

    updateManualPreview() {
        const startVal = document.getElementById('manual-start').value;
        const endVal = document.getElementById('manual-end').value;
        const preview = document.getElementById('manual-preview');
        const durationEl = document.getElementById('manual-duration');
        if (!startVal || !endVal) { preview.style.display = 'none'; return; }
        const start = new Date(startVal);
        const end = new Date(endVal);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) { preview.style.display = 'none'; return; }
        if (end <= start) {
            preview.style.display = 'block';
            preview.style.background = 'var(--danger-light)';
            preview.style.borderColor = 'var(--danger)';
            durationEl.innerText = '⚠️ La hora de fin debe ser posterior';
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

    async saveManualTime() {
        const startVal = document.getElementById('manual-start').value;
        const endVal = document.getElementById('manual-end').value;
        const note = document.getElementById('manual-note').value.trim();
        if (!startVal || !endVal) { alert('⚠️ Indica fecha/hora de inicio y fin'); return; }
        const start = new Date(startVal);
        const end = new Date(endVal);
        if (end <= start) { alert('⚠️ La hora de fin debe ser posterior'); return; }
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const log = { id: Date.now(), start: start.toISOString(), end: end.toISOString(), durationMs: end - start, manual: true, note: note };
        if (!o.timeLogs) o.timeLogs = [];
        o.timeLogs.push(log);
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        document.getElementById('modal-manual-time').classList.remove('show');
        this.renderTimeLogs(o.timeLogs);
        this.calcCosts();
        this.updateSync('synced', '✅ Tiempo manual añadido');
    }

    async deleteTimeLog(logId) {
        if (!confirm('¿Eliminar este periodo de tiempo?')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.timeLogs = (o.timeLogs || []).filter(l => l.id !== logId);
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.renderTimeLogs(o.timeLogs);
        this.calcCosts();
        this.updateSync('synced', '🗑️ Periodo eliminado');
    }

    renderTimeLogs(logs) {
        const c = document.getElementById('time-logs-list');
        if (!c) return;
        c.innerHTML = '';
        let totalMs = 0;
        const sortedLogs = [...(logs || [])].sort((a,b) => new Date(b.start) - new Date(a.start));
        if (sortedLogs.length === 0) {
            c.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px; font-size:13px">No hay periodos registrados</p>';
        }
        sortedLogs.forEach(log => {
            totalMs += log.durationMs;
            const start = new Date(log.start);
            const end = new Date(log.end);
            const hours = Math.floor(log.durationMs / 3600000);
            const mins = Math.round((log.durationMs % 3600000) / 60000);
            const div = document.createElement('div');
            div.className = 'log-item-extended' + (log.manual ? ' manual' : '');
            div.innerHTML = `
                <button class="log-delete" onclick="app.deleteTimeLog(${log.id})" title="Eliminar">×</button>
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

    async reopenOrder() {
        if (!confirm('¿Reabrir esta orden?\n\nVolverá al estado activo y podrás editarla de nuevo.')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.status = 'active';
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.updateSync('synced', '🔄 Orden reabierta');
        this.openDetail(this.currentId);
    }

    async duplicateOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const confirmMsg = `¿Duplicar orden de ${o.cli.name} (${o.veh.plate})?\n\n✅ Se conservarán:\n• Cliente, vehículo, tarifa\n\n❌ Se limpiarán:\n• Trabajo, observaciones, tiempos\n• Materiales, fotos, firma\n\nPulsa ACEPTAR.`;
        if (!confirm(confirmMsg)) return;
        try {
            const newId = Date.now();
            const invoice = await this.getNextInvoiceNumber();
            const newOrder = {
                id: newId, invoice: invoice, createdAt: new Date().toISOString(),
                status: 'active', paid: false, urgent: false,
                veh: { ...o.veh }, cli: { ...o.cli }, rate: o.rate || 0, discount: 0,
                work: '', notes: '', photos: [], timeLogs: [], mats: [],
                totals: { labor:0, mat:0, subtotal:0, discount:0, base:0, iva:0, total:0, profit:0 },
                sig: '', safe: false
            };
            this.orders.push(newOrder);
            this.saveToLocalStorage();
            this.saveOrderToFirebase(newOrder);
            this.updateSync('synced', '📋 Orden duplicada');
            this.currentId = newId;
            this.openDetail(newId);
        } catch (err) {
            console.error('Error duplicando:', err);
            alert('Error: ' + err.message);
        }
    }

    async toggleUrgent() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.urgent = document.getElementById('d-urgent').checked;
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.updateSync('synced', o.urgent ? '⚡ Marcada urgente' : '✓ Urgencia quitada');
    }

    async deleteOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.status !== 'active') { alert('⚠️ No se puede eliminar una orden finalizada.'); return; }
        if (o.runningSince) { alert('⚠️ Para el temporizador antes.'); return; }
        const confirmText = `¿ELIMINAR esta orden?\n\n📋 ${o.invoice}\n🚗 ${o.veh.plate}\n👤 ${o.cli.name}\n\n⚠️ NO se puede deshacer.`;
        if (!confirm(confirmText)) return;
        try {
            this.updateSync('syncing', 'Eliminando...');
            this.orders = this.orders.filter(x => x.id !== o.id);
            this.saveToLocalStorage();
            if (firebaseReady && db) {
                try { await db.collection('orders').doc(o.id.toString()).delete(); } 
                catch(e) { console.warn('⚠️ No se pudo eliminar en Firebase:', e.message); }
            }
            this.updateSync('synced', '🗑️ Orden eliminada');
            this.nav('main');
        } catch (e) {
            console.error('Error eliminando:', e);
            alert('Error: ' + e.message);
        }
    }

    async finishOrder() {
        if (!confirm('¿Finalizar orden? Se habilitará la facturación.')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        let stoppedTimer = false;
        if (o.runningSince) {
            const start = new Date(o.runningSince);
            const end = new Date();
            const log = { id: Date.now(), start: start.toISOString(), end: end.toISOString(), durationMs: end - start, manual: false, note: 'Parado automáticamente al finalizar' };
            if (!o.timeLogs) o.timeLogs = [];
            o.timeLogs.push(log);
            delete o.runningSince;
            stoppedTimer = true;
        }
        o.status = 'completed';
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        if (stoppedTimer) {
            this.updateSync('synced', '✅ Orden finalizada (temporizador parado)');
        } else {
            this.updateSync('synced', '✅ Orden finalizada');
        }
        this.openDetail(this.currentId);
    }

    checkAndPdf() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.status !== 'completed') { alert('⚠️ Finaliza la orden primero'); return; }
        
        const hasLabor = (o.totals?.labor || 0) > 0;
        const hasMaterials = (o.mats && o.mats.length > 0 && o.totals?.mat > 0);
        
        if (!hasLabor && !hasMaterials) {
            if (!confirm('⚠️ La orden no tiene tiempos ni materiales registrados.\n\n¿Generar factura con total 0€ de todos modos?')) {
                return;
            }
        }
        
        this.pdf('factura');
    }

    autoSaveDetail() {
        if (this.autoSaveTimeout) clearTimeout(this.autoSaveTimeout);
        this.autoSaveTimeout = setTimeout(() => {
            const o = this.orders.find(x => x.id === this.currentId);
            if (!o) return;
            o.rate = parseFloat(document.getElementById('d-rate').value) || 0;
            o.discount = parseFloat(document.getElementById('d-discount').value) || 0;
            this.saveToLocalStorage();
            this.saveOrderToFirebase(o);
        }, 500);
    }

    calcCosts() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        o.rate = parseFloat(document.getElementById('d-rate').value) || 0;
        o.discount = parseFloat(document.getElementById('d-discount').value) || 0;
        if (o.rate < 0) o.rate = 0;
        if (o.discount < 0) o.discount = 0;
        if (o.discount > 100) o.discount = 100;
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

    renderCatalogBtns() {
        const c = document.getElementById('cat-btns');
        if (!c) return;
        c.innerHTML = '';
        const searchEl = document.getElementById('catalog-search');
        const search = searchEl ? searchEl.value.toLowerCase().trim() : '';
        const catalog = this.settings.catalog || [];
        const filtered = search ? catalog.filter(item => item.n.toLowerCase().includes(search)) : catalog;
        filtered.forEach(item => {
            const b = document.createElement('div');
            b.className = 'chip';
            b.innerText = `${item.n} (${item.p}€)`;
            b.onclick = () => this.addFromCat(item);
            c.appendChild(b);
        });
        if (filtered.length === 0 && search) {
            c.innerHTML = '<p style="color:var(--text-muted); font-size:12px; padding:8px">Sin resultados</p>';
        }
    }

    addFromCat(item) {
        const rows = document.querySelectorAll('.mat-row');
        let found = false;
        rows.forEach(r => {
            const mn = r.querySelector('.mn');
            if (mn && mn.value === item.n) {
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
            <input class="mq" type="number" value="${q}" min="0" oninput="app.calcCosts()">
            <input class="mp" type="number" value="${p}" step="0.01" min="0" oninput="app.calcCosts()">
            <input class="mc" type="number" value="${c||0}" step="0.01" min="0" oninput="app.calcCosts()" style="display:none">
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
            o.mats.push({ n: r.querySelector('.mn').value, q: r.querySelector('.mq').value, p: r.querySelector('.mp').value, c: r.querySelector('.mc').value });
        });
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.updateSync('synced', '✅ Cambios guardados');
    }

    takePhoto() { 
        if (this.tempPhotos.length >= this.MAX_PHOTOS) { alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`); return; }
        document.getElementById('photo-input').click(); 
    }

    async handlePhoto(input) {
        if (!input.files || !input.files[0]) return;
        if (this.tempPhotos.length >= this.MAX_PHOTOS) { alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`); input.value = ''; return; }
        try {
            const compressed = await this.compressImage(input.files[0], 600, 0.5);
            this.tempPhotos.push(compressed);
            this.renderTempPhotos();
        } catch (e) { console.error('Error foto:', e); alert('Error al procesar imagen'); }
        input.value = '';
    }

    compressImage(file, maxW, quality) {
        return new Promise((resolve, reject) => {
            if (file.size > 10 * 1024 * 1024) { reject(new Error('Imagen muy grande')); return; }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Error leyendo'));
            reader.onload = (e) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Error cargando'));
                img.onload = () => {
                    try {
                        const canvas = document.createElement('canvas');
                        let w = img.width, h = img.height;
                        if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
                        canvas.width = w; canvas.height = h;
                        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                        resolve(canvas.toDataURL('image/jpeg', quality));
                    } catch (err) { reject(err); }
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        });
    }

    renderTempPhotos() {
        const div = document.getElementById('photos-preview');
        if (!div) return;
        div.innerHTML = this.tempPhotos.map((p, i) =>
            `<div class="photo-thumb"><img src="${p}"><button type="button" class="remove-photo" onclick="app.removeTempPhoto(${i})">×</button></div>`
        ).join('');
    }

    removeTempPhoto(i) { this.tempPhotos.splice(i, 1); this.renderTempPhotos(); }

    voice(targetId) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) { alert('Dictado no soportado. Usa Chrome.'); return; }
        if (!this.recognition) {
            this.recognition = new SR();
            this.recognition.lang = 'es-ES';
            this.recognition.continuous = false;
            this.recognition.interimResults = false;
        }
        const target = document.getElementById(targetId);
        if (!target) return;
        const btn = document.querySelector(`[onclick="app.voice('${targetId}')"]`);
        this.recognition.onstart = () => { if (btn) btn.classList.add('recording'); };
        this.recognition.onresult = (e) => {
            const text = e.results[0][0].transcript;
            target.value += (target.value ? ' ' : '') + text;
            if (btn) btn.classList.remove('recording');
        };
        this.recognition.onerror = () => { if (btn) btn.classList.remove('recording'); };
        this.recognition.onend = () => { if (btn) btn.classList.remove('recording'); };
        try { this.recognition.start(); } catch (e) { console.error('Error voz:', e); }
    }

    checkHistory(plate) {
        if (this.editingOrderId) return;
        plate = plate.toUpperCase().trim();
        if (!plate) return;
        const hist = this.orders.filter(o => o.veh && o.veh.plate === plate).sort((a,b) => b.id - a.id);
        if (hist.length > 0) {
            const last = hist[0];
            ['name','nif','phone','addr','city','prov','cp'].forEach(k => {
                const el = document.getElementById(`f-${k}`);
                if (el && last.cli && last.cli[k]) el.value = last.cli[k];
            });
            const brandEl = document.getElementById('f-brand');
            if (brandEl && last.veh && last.veh.brand) brandEl.value = last.veh.brand;
            document.getElementById('hist-msg').style.display = 'block';
        }
    }

    showHistModal() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const hist = this.orders.filter(x => x.veh && x.veh.plate === o.veh.plate).sort((a,b) => b.id - a.id);
        const content = document.getElementById('hist-content');
        content.innerHTML = hist.map(h => {
            const photosHtml = (h.photos && h.photos.length > 0) ? 
                `<div class="hist-item-photos">${h.photos.slice(0,4).map(p => `<img src="${p}" onclick="app.showPhoto('${p.replace(/'/g, "\\'")}')">`).join('')}</div>` : '';
            const totalMs = (h.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0);
            const hours = Math.floor(totalMs / 3600000);
            const mins = Math.round((totalMs % 3600000) / 60000);
            const timesHtml = totalMs > 0 ? `<div class="hist-item-times">⏱️ ${hours}h ${String(mins).padStart(2,'0')}min trabajadas</div>` : '';
            return `
                <div class="hist-item">
                    <div class="hist-item-header">
                        <strong>${new Date(h.createdAt).toLocaleDateString('es-ES')}</strong>
                        <span>${(h.totals?.total||0).toFixed(2)}€ ${h.paid?'✅':'💳'}</span>
                    </div>
                    <div class="hist-item-work">${h.work || 'Sin descripción'}</div>
                    ${timesHtml}
                    ${h.notes ? `<div class="hist-item-notes">📝 ${h.notes}</div>` : ''}
                    ${photosHtml}
                </div>
            `;
        }).join('') || '<p style="color:var(--text-muted); text-align:center">Sin historial</p>';
        document.getElementById('modal-hist').classList.add('show');
    }

    // ✅ CORREGIDO: PDF con saltos de página robustos
    pdf(type) {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        try {
            const doc = new jsPDF();
            const s = this.settings;
            const color = [37, 99, 235];
            
            // Cabecera
            doc.setFillColor(...color);
            doc.rect(0, 0, 210, 40, 'F');
            doc.setTextColor(255, 255, 255);
            if (s.logo) { 
                try { 
                    const format = s.logo.startsWith('data:image/png') ? 'PNG' : 'JPEG';
                    doc.addImage(s.logo, format, 10, 5, 30, 30); 
                } catch(e) { console.warn('⚠️ Logo error:', e.message); }
            }
            doc.setFontSize(20);
            doc.text(s.name || 'TALLER', 50, 20);
            doc.setFontSize(10);
            doc.text(`${s.addr || ''} | NIF: ${s.nif || ''}`, 50, 28);
            doc.text(`${s.phone || ''} | ${s.email || ''}`, 50, 34);
            
            // Título
            doc.setTextColor(50, 50, 50);
            doc.setFontSize(16);
            doc.text(type === 'factura' ? `FACTURA ${o.invoice}` : 'RESGUARDO DE ENTRADA', 105, 60, {align:'center'});
            doc.setFontSize(10);
            doc.setTextColor(100, 100, 100);
            doc.text(`Fecha: ${new Date().toLocaleDateString('es-ES')}`, 105, 66, {align:'center'});
            
            // Caja cliente/vehículo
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
            doc.text(`${o.cli.addr || ''}, ${o.cli.cp || ''} ${o.cli.city || ''}`, 15, 98);
            doc.text(`${o.veh.plate} | ${o.veh.brand}`, 110, 92);
            const kmText = (o.veh.km && o.veh.km > 0) ? `Km: ${o.veh.km}` : 'Km: -';
            doc.text(kmText, 110, 98);
            
            let y = 130;
            const PAGE_HEIGHT = 280;
            const MARGIN_TOP = 20;
            
            // Función auxiliar para salto de página seguro
            const checkPageBreak = (needed) => {
                if (y + needed > PAGE_HEIGHT) {
                    doc.addPage();
                    y = MARGIN_TOP;
                    return true;
                }
                return false;
            };
            
            // Trabajo
            if (o.work && o.work.trim() !== '') {
                const workLines = doc.splitTextToSize(o.work, 175);
                const workHeight = Math.min(80, Math.max(18, workLines.length * 5 + 12));
                checkPageBreak(workHeight + 10);
                
                doc.setFillColor(219, 234, 254);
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
            
            // Observaciones
            if (o.notes && o.notes.trim() !== '') {
                const notesLines = doc.splitTextToSize(o.notes, 175);
                const notesHeight = Math.min(50, Math.max(18, notesLines.length * 5 + 12));
                checkPageBreak(notesHeight + 10);
                
                doc.setFillColor(254, 243, 199);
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
                // Desglose de tiempos
                if (o.timeLogs && o.timeLogs.length > 0) {
                    const headerHeight = 14;
                    const linesHeight = o.timeLogs.length * 6 + 10;
                    checkPageBreak(headerHeight + linesHeight + 10);
                    
                    doc.setFillColor(240, 253, 244);
                    doc.roundedRect(10, y, 190, 10, 3, 3, 'F');
                    doc.setTextColor(22, 101, 52);
                    doc.setFontSize(10);
                    doc.setFont(undefined, 'bold');
                    doc.text('DESGLOSE DE TIEMPOS', 15, y + 7);
                    y += 14;
                    doc.setFont(undefined, 'normal');
                    doc.setFontSize(9);
                    doc.setTextColor(50, 50, 50);
                    
                    let totalHours = 0;
                    o.timeLogs.forEach(log => {
                        checkPageBreak(10);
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
                    checkPageBreak(10);
                    doc.setFont(undefined, 'bold');
                    doc.text(`TOTAL: ${Math.floor(totalHours)}h ${Math.round((totalHours%1)*60)}min × ${o.rate}€/h = ${o.totals.labor.toFixed(2)}€`, 15, y);
                    y += 10;
                }
                
                // Tabla conceptos
                checkPageBreak(20);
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
                    checkPageBreak(10);
                    doc.text('Mano de Obra', 15, y);
                    doc.text(o.totals.labor.toFixed(2)+' €', 185, y, {align:'right'});
                    y += 10;
                }
                (o.mats || []).forEach(m => {
                    checkPageBreak(10);
                    doc.text(`${m.n || 'Varios'} (${m.q}ud)`, 15, y);
                    doc.text((m.q*m.p).toFixed(2)+' €', 185, y, {align:'right'});
                    y += 10;
                });
                
                checkPageBreak(40);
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
            
            if (o.sig) { 
                try { 
                    checkPageBreak(40);
                    doc.addImage(o.sig, 'PNG', 120, y, 60, 30); 
                    doc.setTextColor(100, 100, 100);
                    doc.setFontSize(9);
                    doc.text('Firma del cliente', 135, y + 35);
                } catch(e) { console.warn('⚠️ Firma error:', e.message); }
            }
            
            doc.save(`${type}_${o.veh.plate}_${o.invoice}.pdf`);
        } catch (err) {
            console.error('Error PDF:', err);
            alert('Error al generar PDF: ' + err.message);
        }
    }

    showWhatsAppTemplates() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const list = document.getElementById('wa-templates-list');
        const vars = { nombre: o.cli.name || '', matricula: o.veh.plate || '', total: (o.totals?.total || 0).toFixed(2), trabajo: o.work || '' };
        list.innerHTML = (this.settings.templates || []).map((tpl) => {
            let text = tpl.text;
            Object.keys(vars).forEach(key => { text = text.replace(new RegExp(`\\{${key}\\}`, 'g'), vars[key]); });
            const escapedText = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\n/g, '\\n');
            return `
                <div class="template-item">
                    <strong>${tpl.name}</strong>
                    <div class="tpl-text">${text}</div>
                    <button class="btn-outline" style="width:100%" onclick="app.sendWhatsAppWithText('${escapedText}')">📤 Usar plantilla</button>
                </div>
            `;
        }).join('') || '<p style="color:var(--text-muted)">No hay plantillas</p>';
        document.getElementById('wa-custom').value = '';
        document.getElementById('modal-wa').classList.add('show');
    }

    sendWhatsAppWithText(text) {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        let p = (o.cli.phone || '').replace(/\D/g, '');
        if (p.length === 9) p = '34' + p;
        if (!p) { alert('⚠️ Falta teléfono'); return; }
        window.open(`https://wa.me/${p}?text=${encodeURIComponent(text)}`, '_blank');
        document.getElementById('modal-wa').classList.remove('show');
    }

    sendWhatsApp() {
        const custom = document.getElementById('wa-custom').value.trim();
        if (!custom) { alert('Escribe un mensaje o usa una plantilla'); return; }
        this.sendWhatsAppWithText(custom);
    }

    renderSum() {
        const m = document.getElementById('sum-month').value;
        if (!m) return;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m) && o.status === 'completed');
        let t=0, b=0, i=0, profit=0, paid=0, pending=0, totalHoursMs=0;
        list.forEach(o => {
            t += o.totals?.total || 0; b += o.totals?.base || 0; i += o.totals?.iva || 0;
            profit += o.totals?.profit || 0;
            if (o.paid) paid += o.totals?.total || 0;
            else pending += o.totals?.total || 0;
            totalHoursMs += (o.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0);
        });
        const totalHours = totalHoursMs / 3600000;
        document.getElementById('s-tot').innerText = t.toFixed(0)+'€';
        document.getElementById('s-base').innerText = b.toFixed(0)+'€';
        document.getElementById('s-iva').innerText = i.toFixed(0)+'€';
        document.getElementById('s-profit').innerText = profit.toFixed(0)+'€';
        document.getElementById('s-paid').innerText = paid.toFixed(0)+'€';
        document.getElementById('s-pending').innerText = pending.toFixed(0)+'€';
        document.getElementById('s-hours').innerText = totalHours.toFixed(1)+'h';
        document.getElementById('s-count').innerText = list.length;
        document.getElementById('sum-list').innerHTML = list.length > 0 ? list.map(o => {
            const icon = o.paid ? '✅' : '💳';
            return `<div class="simple-item ${o.paid?'':'unpaid'}" onclick="app.togglePaid(${o.id})">
                <span>${o.invoice} ${o.cli.name} ${icon}</span>
                <b>${(o.totals?.total||0).toFixed(2)}€</b>
            </div>`;
        }).join('') : '<p style="text-align:center; color:var(--text-muted); padding:20px">Sin facturas este mes</p>';
    }

    async togglePaid(id) {
        const o = this.orders.find(x => x.id === id);
        if (!o) return;
        o.paid = !o.paid;
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.updateSync('synced', o.paid ? '✅ Marcado como pagado' : '💳 Marcado como pendiente');
        this.renderSum();
    }

    csv() {
        const m = document.getElementById('sum-month').value;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m));
        let csv = 'Fecha,Factura,Cliente,NIF,Trabajo,Horas,Base,Descuento,IVA,Total,Margen,Pagado\n';
        list.forEach(o => {
            const hours = (o.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0) / 3600000;
            const work = (o.work || '').replace(/"/g, '""').replace(/\n/g, ' ');
            csv += `${o.createdAt.split('T')[0]},${o.invoice},"${o.cli.name}","${o.cli.nif}","${work}",${hours.toFixed(2)},${(o.totals?.base||0).toFixed(2)},${(o.totals?.discount||0).toFixed(2)},${(o.totals?.iva||0).toFixed(2)},${(o.totals?.total||0).toFixed(2)},${(o.totals?.profit||0).toFixed(2)},${o.paid?'Sí':'No'}\n`;
        });
        const blob = new Blob(['\uFEFF' + csv], {type:'text/csv;charset=utf-8'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `resumen_${m}.csv`;
        a.click();
    }

    async exportZip() {
        const m = document.getElementById('sum-month').value;
        if (!m) return;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m) && o.status === 'completed');
        if (list.length === 0) { alert('No hay facturas este mes'); return; }
        this.updateSync('syncing', `Generando ${list.length} PDFs...`);
        try {
            const zip = new JSZip();
            for (const order of list) {
                const doc = new jsPDF();
                this.generateFullPdf(doc, order);
                const pdfBlob = doc.output('blob');
                const fileName = `${order.invoice}_${order.veh.plate.replace(/\s/g,'')}.pdf`;
                zip.file(fileName, pdfBlob);
            }
            const zipBlob = await zip.generateAsync({type:'blob'});
            const a = document.createElement('a');
            a.href = URL.createObjectURL(zipBlob);
            a.download = `facturas_${m}.zip`;
            a.click();
            this.updateSync('synced', `✅ ${list.length} facturas exportadas`);
        } catch (e) {
            console.error('Error ZIP:', e);
            alert('Error al generar ZIP: ' + e.message);
            this.updateSync('offline', 'Error al exportar');
        }
    }

    generateFullPdf(doc, o) {
        const s = this.settings;
        const color = [37, 99, 235];
        doc.setFillColor(...color);
        doc.rect(0, 0, 210, 40, 'F');
        doc.setTextColor(255, 255, 255);
        if (s.logo) { 
            try { 
                const format = s.logo.startsWith('data:image/png') ? 'PNG' : 'JPEG';
                doc.addImage(s.logo, format, 10, 5, 30, 30); 
            } catch(e){} 
        }
        doc.setFontSize(20);
        doc.text(s.name || 'TALLER', 50, 20);
        doc.setFontSize(10);
        doc.text(`${s.addr || ''} | NIF: ${s.nif || ''}`, 50, 28);
        doc.setTextColor(50, 50, 50);
        doc.setFontSize(16);
        doc.text(`FACTURA ${o.invoice}`, 105, 60, {align:'center'});
        doc.setFontSize(10);
        doc.setTextColor(100, 100, 100);
        doc.text(`Fecha: ${new Date(o.createdAt).toLocaleDateString('es-ES')}`, 105, 66, {align:'center'});
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(10, 75, 190, 40, 3, 3, 'F');
        doc.setTextColor(50, 50, 50);
        doc.setFontSize(10);
        doc.text(`${o.cli.name} (${o.cli.nif})`, 15, 85);
        doc.text(`${o.cli.addr || ''}, ${o.cli.cp || ''} ${o.cli.city || ''}`, 15, 92);
        doc.text(`${o.veh.plate} | ${o.veh.brand}`, 15, 99);
        const kmText = (o.veh.km && o.veh.km > 0) ? `Km: ${o.veh.km}` : 'Km: -';
        doc.text(kmText, 15, 106);
        
        let y = 125;
        const PAGE_HEIGHT = 280;
        const MARGIN_TOP = 20;
        const checkPageBreak = (needed) => {
            if (y + needed > PAGE_HEIGHT) {
                doc.addPage();
                y = MARGIN_TOP;
            }
        };
        
        if (o.work && o.work.trim() !== '') {
            const workLines = doc.splitTextToSize(o.work, 175);
            const workHeight = Math.min(60, Math.max(18, workLines.length * 5 + 12));
            checkPageBreak(workHeight + 10);
            doc.setFillColor(219, 234, 254);
            doc.roundedRect(10, y, 190, workHeight, 3, 3, 'F');
            doc.setTextColor(30, 64, 175);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text('TRABAJO:', 15, y + 7);
            doc.setFont(undefined, 'normal');
            doc.setTextColor(30, 41, 59);
            doc.setFontSize(9);
            doc.text(workLines, 15, y + 14);
            y += workHeight + 5;
        }
        
        if (o.timeLogs && o.timeLogs.length > 0) {
            checkPageBreak(30);
            doc.setFillColor(240, 253, 244);
            doc.roundedRect(10, y, 190, 10, 3, 3, 'F');
            doc.setTextColor(22, 101, 52);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text('DESGLOSE DE TIEMPOS', 15, y + 7);
            y += 14;
            doc.setFont(undefined, 'normal');
            doc.setFontSize(9);
            doc.setTextColor(50, 50, 50);
            let totalHours = 0;
            o.timeLogs.forEach(log => {
                checkPageBreak(10);
                const s = new Date(log.start);
                const e = new Date(log.end);
                const hours = log.durationMs / 3600000;
                totalHours += hours;
                const h = Math.floor(hours);
                const m = Math.round((hours - h) * 60);
                doc.text(`• ${s.toLocaleDateString('es-ES')} ${s.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}-${e.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})} (${h}h${m}m)`, 15, y);
                y += 6;
            });
            doc.setFont(undefined, 'bold');
            doc.text(`TOTAL: ${Math.floor(totalHours)}h ${Math.round((totalHours%1)*60)}min × ${o.rate||0}€/h = ${(o.totals?.labor||0).toFixed(2)}€`, 15, y);
            y += 10;
        }
        
        checkPageBreak(20);
        doc.setFillColor(...color);
        doc.rect(10, y, 190, 10, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text('CONCEPTO', 15, y+7);
        doc.text('TOTAL', 185, y+7, {align:'right'});
        y += 15;
        doc.setTextColor(50, 50, 50);
        if (o.totals?.labor > 0) {
            checkPageBreak(10);
            doc.text('Mano de Obra', 15, y);
            doc.text(o.totals.labor.toFixed(2)+' €', 185, y, {align:'right'});
            y += 10;
        }
        (o.mats || []).forEach(m => {
            checkPageBreak(10);
            doc.text(`${m.n || 'Varios'} (${m.q}ud)`, 15, y);
            doc.text((m.q*m.p).toFixed(2)+' €', 185, y, {align:'right'});
            y += 10;
        });
        checkPageBreak(40);
        y += 5;
        doc.line(130, y, 200, y);
        y += 8;
        doc.text('Base:', 130, y);
        doc.text((o.totals?.base||0).toFixed(2)+' €', 185, y, {align:'right'});
        y += 7;
        doc.text('IVA:', 130, y);
        doc.text((o.totals?.iva||0).toFixed(2)+' €', 185, y, {align:'right'});
        y += 10;
        doc.setFillColor(...color);
        doc.rect(130, y-5, 70, 12, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text('TOTAL: ' + (o.totals?.total||0).toFixed(2)+' €', 165, y+3, {align:'right'});
        
        if (o.sig) { 
            try { 
                checkPageBreak(40);
                doc.addImage(o.sig, 'PNG', 120, y, 60, 30); 
            } catch(e){} 
        }
    }

    renderAnnual() {
        const year = parseInt(document.getElementById('annual-year').value) || new Date().getFullYear();
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(year) && o.status === 'completed');
        let total=0, profit=0, totalHours=0;
        const clientsMap = {};
        const materialsMap = {};
        const monthlyMap = {};
        const monthNames = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
        for (let i = 0; i < 12; i++) monthlyMap[i] = { amount: 0, count: 0 };
        list.forEach(o => {
            total += o.totals?.total || 0;
            profit += o.totals?.profit || 0;
            const clientName = o.cli.name;
            clientsMap[clientName] = (clientsMap[clientName] || 0) + (o.totals?.total || 0);
            (o.mats || []).forEach(m => { if (m.n) materialsMap[m.n] = (materialsMap[m.n] || 0) + (parseFloat(m.q) || 0); });
            const date = new Date(o.createdAt);
            const month = date.getMonth();
            monthlyMap[month].amount += o.totals?.total || 0;
            monthlyMap[month].count += 1;
            totalHours += (o.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0) / 3600000;
        });
        const avg = list.length > 0 ? total / list.length : 0;
        let bestMonth = '-';
        let bestAmount = 0;
        Object.keys(monthlyMap).forEach(m => {
            if (monthlyMap[m].amount > bestAmount) { bestAmount = monthlyMap[m].amount; bestMonth = monthNames[m]; }
        });
        document.getElementById('a-tot').innerText = total.toFixed(0)+'€';
        document.getElementById('a-profit').innerText = profit.toFixed(0)+'€';
        document.getElementById('a-count').innerText = list.length;
        document.getElementById('a-avg').innerText = avg.toFixed(0)+'€';
        document.getElementById('a-best-month').innerText = bestMonth;
        document.getElementById('a-hours').innerText = totalHours.toFixed(1)+'h';
        const topClients = Object.entries(clientsMap).sort((a,b) => b[1]-a[1]).slice(0,5);
        document.getElementById('a-top-clients').innerHTML = topClients.length > 0 ?
            topClients.map(([name, amount], i) => `<div class="top-item"><span><span class="rank">#${i+1}</span>${name}</span><strong>${amount.toFixed(0)}€</strong></div>`).join('') : '<p style="color:var(--text-muted)">Sin datos</p>';
        const topMats = Object.entries(materialsMap).sort((a,b) => b[1]-a[1]).slice(0,5);
        document.getElementById('a-top-materials').innerHTML = topMats.length > 0 ?
            topMats.map(([name, qty], i) => `<div class="top-item"><span><span class="rank">#${i+1}</span>${name}</span><strong>${qty.toFixed(0)} uds</strong></div>`).join('') : '<p style="color:var(--text-muted)">Sin datos</p>';
        const chart = document.getElementById('a-monthly-chart');
        chart.innerHTML = monthNames.map((name, i) => {
            const data = monthlyMap[i];
            const isBest = data.amount === bestAmount && data.amount > 0;
            return `<div class="month-box ${isBest ? 'best' : ''}"><div class="month-name">${name}</div><div class="month-amount">${data.amount.toFixed(0)}€</div><div class="month-count">${data.count} ord.</div></div>`;
        }).join('');
    }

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
            const file = input.files[0];
            if (file.size > 2 * 1024 * 1024) { alert('⚠️ Logo muy grande. Máximo 2MB.'); return; }
            const r = new FileReader();
            r.onload = e => {
                this.settings.logo = e.target.result;
                const prev = document.getElementById('logo-prev');
                if (prev) { prev.src = e.target.result; prev.style.display = 'inline-block'; }
            };
            r.readAsDataURL(file);
        }
    }

    async saveSet() {
        ['name','nif','addr','phone','email'].forEach(k => {
            const el = document.getElementById(`set-${k}`);
            if (el) this.settings[k] = el.value;
        });
        this.saveToLocalStorage();
        this.saveSettingsToFirebase();
        this.updateSync('synced', '✅ Configuración guardada');
    }

    renderSetCat() {
        const list = document.getElementById('set-cat-list');
        if (!list) return;
        const catalog = this.settings.catalog || [];
        list.innerHTML = catalog.length > 0 ? catalog.map((c,i) =>
            `<div class="cat-edit-item">
                <span><strong>${c.n}</strong></span>
                <span style="color:var(--primary)">${c.p}€</span>
                <span style="color:var(--text-light); font-size:11px">C:${c.c||0}€</span>
                <button class="btn-clear" onclick="app.delCat(${i})">×</button>
            </div>`
        ).join('') : '<p style="color:var(--text-muted); text-align:center">Sin conceptos</p>';
    }

    async addCat() {
        const n = document.getElementById('new-cat-n').value.trim();
        const p = parseFloat(document.getElementById('new-cat-p').value);
        const c = parseFloat(document.getElementById('new-cat-c').value) || 0;
        if (!n) { alert('⚠️ Indica un nombre'); return; }
        if (isNaN(p) || p < 0) { alert('⚠️ Precio no válido'); return; }
        if (!this.settings.catalog) this.settings.catalog = [];
        this.settings.catalog.push({n, p, c});
        this.saveToLocalStorage();
        this.saveSettingsToFirebase();
        this.renderSetCat();
        this.renderCatalogBtns();
        document.getElementById('new-cat-n').value = '';
        document.getElementById('new-cat-p').value = '';
        document.getElementById('new-cat-c').value = '';
        this.updateSync('synced', '✅ Concepto añadido');
    }

    async delCat(i) {
        if (!confirm('¿Eliminar este concepto?')) return;
        this.settings.catalog.splice(i, 1);
        this.saveToLocalStorage();
        this.saveSettingsToFirebase();
        this.renderSetCat();
        this.renderCatalogBtns();
    }

    renderTemplates() {
        const list = document.getElementById('set-templates-list');
        if (!list) return;
        const templates = this.settings.templates || [];
        list.innerHTML = templates.length > 0 ? templates.map((t,i) =>
            `<div class="template-item">
                <strong>${t.name}</strong>
                <div class="tpl-text">${t.text}</div>
                <div class="tpl-actions">
                    <button class="btn-clear" onclick="app.delTemplate(${i})">🗑️ Eliminar</button>
                </div>
            </div>`
        ).join('') : '<p style="color:var(--text-muted); text-align:center">Sin plantillas</p>';
    }

    async addTemplate() {
        const name = document.getElementById('new-tpl-name').value.trim();
        const text = document.getElementById('new-tpl-text').value.trim();
        if (!name || !text) { alert('⚠️ Indica nombre y mensaje'); return; }
        if (!this.settings.templates) this.settings.templates = [];
        this.settings.templates.push({name, text});
        this.saveToLocalStorage();
        this.saveSettingsToFirebase();
        this.renderTemplates();
        document.getElementById('new-tpl-name').value = '';
        document.getElementById('new-tpl-text').value = '';
        this.updateSync('synced', '✅ Plantilla añadida');
    }

    async delTemplate(i) {
        if (!confirm('¿Eliminar esta plantilla?')) return;
        this.settings.templates.splice(i, 1);
        this.saveToLocalStorage();
        this.saveSettingsToFirebase();
        this.renderTemplates();
    }

    async backup() {
        const data = JSON.stringify({ orders: this.orders, settings: this.settings, date: new Date().toISOString(), version: '2.2' });
        const blob = new Blob([data], {type:'application/json'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `backup_${new Date().toISOString().split('T')[0]}.json`;
        a.click();
        this.updateSync('synced', '✅ Copia descargada');
    }

    async restore(input) {
        if (!input.files[0]) return;
        if (!confirm('¿Restaurar copia? Se sobrescribirán TODOS los datos.')) return;
        const r = new FileReader();
        r.onload = async (e) => {
            try {
                const d = JSON.parse(e.target.result);
                if (!d.orders || !Array.isArray(d.orders)) throw new Error('Formato inválido');
                this.orders = d.orders || [];
                this.settings = d.settings || this.settings;
                this.saveToLocalStorage();
                if (firebaseReady && db) {
                    this.updateSync('syncing', 'Restaurando en la nube...');
                    try {
                        const snap = await db.collection('orders').get();
                        const batch = db.batch();
                        snap.docs.forEach(doc => batch.delete(doc.ref));
                        await batch.commit();
                        for (const order of d.orders) {
                            const data = { ...order };
                            const id = data.id;
                            delete data.id;
                            await db.collection('orders').doc(id.toString()).set(data);
                        }
                        if (d.settings) await db.collection('settings').doc('main').set(d.settings);
                    } catch (err) {
                        console.warn('⚠️ No se pudo restaurar en Firebase:', err.message);
                    }
                }
                alert('✅ Copia restaurada');
                location.reload();
            } catch (err) { 
                console.error('Error restaurando:', err); 
                alert('Error: ' + err.message); 
            }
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