const { jsPDF } = window.jspdf;

// ============================================
// 🔥 CONFIGURACIÓN DE FIREBASE
// ============================================
// ⚠️ PEGA AQUÍ TU firebaseConfig DE FIREBASE:
const firebaseConfig = {
    apiKey: "AIzaSyCLp5CGnQlzHk74BURQHnbbPXjLR9f0IY0",
    authDomain: "app-fullcamper.firebaseapp.com",
    databaseURL: "https://app-fullcamper-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "app-fullcamper",
    storageBucket: "app-fullcamper.firebasestorage.app",
    messagingSenderId: "1058209128963",
    appId: "1:1058209128963:web:a8f5a6650b5c4e77fe2436"
};

// Inicializar Firebase
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// Habilitar persistencia offline
db.enablePersistence().catch((err) => {
    if (err.code === 'failed-precondition') {
        console.warn('Persistencia offline no disponible');
    } else if (err.code === 'unimplemented') {
        console.warn('Navegador no soporta persistencia offline');
    }
});

// ============================================
// APP PRINCIPAL
// ============================================
class App {
    constructor() {
        this.orders = [];
        this.settings = {
            catalog: [
                {n:'Box 1h', p:15, c:0},
                {n:'Aceite 5L', p:38, c:20},
                {n:'Filtro', p:12, c:5}
            ]
        };
        this.currentId = null;
        this.tempPhotos = [];
        this.recognition = null;
        this.isOnline = navigator.onLine;
        this.userId = this.getOrCreateUserId();
        
        this.init();
    }

    getOrCreateUserId() {
        let id = localStorage.getItem('taller_user_id');
        if (!id) {
            id = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem('taller_user_id', id);
        }
        return id;
    }

    async init() {
        try {
            // Verificar configuración de Firebase
            if (firebaseConfig.apiKey === "PEGA_AQUI_TU_API_KEY") {
                console.warn('⚠️ Firebase no configurado. Funcionando en modo local.');
                this.loadFromLocalStorage();
            } else {
                await this.loadFromFirebase();
                this.setupRealtimeListeners();
            }
            
            this.setupOnlineDetection();
            this.loadSettingsUI();
            this.renderCatalogBtns();
            
            const now = new Date();
            document.getElementById('sum-month').value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
            
            this.canvasNew = document.getElementById('sig-canvas-new');
            this.ctxNew = this.canvasNew.getContext('2d');
            this.setupSignature(this.canvasNew, this.ctxNew);
            
            this.updateSyncIndicator('synced', 'Listo ✓');
            
        } catch (err) {
            console.error('Error inicializando:', err);
            this.loadFromLocalStorage();
            this.updateSyncIndicator('offline', 'Modo local');
        }
    }

    // ============================================
    // FALLBACK LOCAL (si Firebase falla)
    // ============================================
    loadFromLocalStorage() {
        try {
            const savedOrders = localStorage.getItem('taller_orders');
            if (savedOrders) this.orders = JSON.parse(savedOrders);
            
            const savedSettings = localStorage.getItem('taller_settings');
            if (savedSettings) this.settings = JSON.parse(savedSettings);
        } catch (err) {
            console.error('Error cargando localStorage:', err);
        }
    }

    saveToLocalStorage() {
        try {
            localStorage.setItem('taller_orders', JSON.stringify(this.orders));
            localStorage.setItem('taller_settings', JSON.stringify(this.settings));
        } catch (err) {
            console.error('Error guardando localStorage:', err);
        }
    }

    // ============================================
    // SINCRONIZACIÓN FIREBASE
    // ============================================
    setupRealtimeListeners() {
        db.collection('orders').onSnapshot((snapshot) => {
            snapshot.docChanges().forEach((change) => {
                const data = change.doc.data();
                const order = { id: parseInt(change.doc.id), ...data };
                
                if (change.type === 'added' || change.type === 'modified') {
                    const idx = this.orders.findIndex(o => o.id === order.id);
                    if (idx >= 0) this.orders[idx] = order;
                    else this.orders.push(order);
                } else if (change.type === 'removed') {
                    this.orders = this.orders.filter(o => o.id !== order.id);
                }
            });
            
            if (document.getElementById('screen-main').classList.contains('active')) {
                this.renderList();
            }
            
            this.updateSyncIndicator('synced', 'Sincronizado ✓');
        }, (error) => {
            console.error('Error en listener:', error);
            this.updateSyncIndicator('offline', 'Sin conexión');
        });

        db.collection('settings').doc('main').onSnapshot((doc) => {
            if (doc.exists) {
                this.settings = doc.data();
                this.loadSettingsUI();
                this.renderCatalogBtns();
            }
        });
    }

    setupOnlineDetection() {
        window.addEventListener('online', () => {
            this.isOnline = true;
            this.updateSyncIndicator('synced', 'Sincronizado ✓');
        });
        
        window.addEventListener('offline', () => {
            this.isOnline = false;
            this.updateSyncIndicator('offline', 'Sin conexión');
        });
    }

    updateSyncIndicator(status, text) {
        const indicator = document.getElementById('sync-indicator');
        const syncText = document.getElementById('sync-text');
        if (!indicator) return;
        
        indicator.classList.remove('hidden', 'synced', 'offline');
        indicator.classList.add(status);
        syncText.textContent = text;
        
        if (status === 'synced') {
            setTimeout(() => indicator.classList.add('hidden'), 3000);
        }
    }

    async saveOrderToFirebase(order) {
        const orderData = { ...order };
        const id = orderData.id;
        delete orderData.id;
        orderData.lastModified = new Date().toISOString();
        orderData.modifiedBy = this.userId;
        
        try {
            this.updateSyncIndicator('syncing', 'Sincronizando...');
            await db.collection('orders').doc(id.toString()).set(orderData);
            this.saveToLocalStorage(); // Backup local
        } catch (err) {
            console.error('Error Firebase, guardando local:', err);
            this.saveToLocalStorage();
            this.updateSyncIndicator('offline', 'Guardado local');
        }
    }

    async saveSettingsToFirebase() {
        try {
            this.updateSyncIndicator('syncing', 'Sincronizando...');
            await db.collection('settings').doc('main').set(this.settings);
            this.saveToLocalStorage();
        } catch (err) {
            console.error('Error Firebase settings:', err);
            this.saveToLocalStorage();
        }
    }

    async loadFromFirebase() {
        const ordersSnap = await db.collection('orders').get();
        this.orders = ordersSnap.docs.map(doc => ({
            id: parseInt(doc.id),
            ...doc.data()
        }));
        
        const settingsDoc = await db.collection('settings').doc('main').get();
        if (settingsDoc.exists) {
            this.settings = settingsDoc.data();
        } else {
            await this.saveSettingsToFirebase();
        }
        
        this.saveToLocalStorage();
    }

    // ============================================
    // FIRMA
    // ============================================
    setupSignature(canvas, ctx) {
        let drawing = false;
        ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#000';
        const getPos = (e) => {
            const rect = canvas.getBoundingClientRect();
            const cx = e.touches ? e.touches[0].clientX : e.clientX;
            const cy = e.touches ? e.touches[0].clientY : e.clientY;
            return { x: cx - rect.left, y: cy - rect.top };
        };
        const start = (e) => { if(e.type==='touchstart') e.preventDefault(); drawing=true; const {x,y}=getPos(e); ctx.beginPath(); ctx.moveTo(x,y); };
        const draw = (e) => { if(!drawing) return; if(e.type==='touchmove') e.preventDefault(); const {x,y}=getPos(e); ctx.lineTo(x,y); ctx.stroke(); };
        const end = () => { drawing=false; };
        canvas.addEventListener('mousedown', start); canvas.addEventListener('mousemove', draw); canvas.addEventListener('mouseup', end);
        canvas.addEventListener('touchstart', start, {passive:false}); canvas.addEventListener('touchmove', draw, {passive:false}); canvas.addEventListener('touchend', end);
    }

    clearSig(type) { 
        if(type==='new') this.ctxNew.clearRect(0,0,this.canvasNew.width, this.canvasNew.height); 
    }

    // ============================================
    // NAVEGACIÓN
    // ============================================
    nav(screen) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        document.getElementById(`screen-${screen}`).classList.add('active');
        window.scrollTo(0,0);
        if(screen === 'main') this.renderList();
        if(screen === 'summary') this.renderSum();
    }

    // ============================================
    // LISTAS
    // ============================================
    renderList(filter = '') {
        const act = document.getElementById('list-active');
        const done = document.getElementById('list-done');
        act.innerHTML = ''; done.innerHTML = '';
        
        const f = this.orders.filter(o => 
            (o.cli && o.cli.name && o.cli.name.toLowerCase().includes(filter.toLowerCase())) || 
            (o.veh && o.veh.plate && o.veh.plate.includes(filter.toUpperCase()))
        ).sort((a,b) => b.id - a.id);

        document.getElementById('count-active').innerText = this.orders.filter(o=>o.status==='active').length;

        f.forEach(o => {
            if(o.status === 'active') {
                const div = document.createElement('div');
                div.className = 'order-card';
                div.innerHTML = `<h4>${o.veh.plate}</h4><p>${o.cli.name} • ${(o.work||'').substring(0,40)}...</p>`;
                div.onclick = () => this.openDetail(o.id);
                act.appendChild(div);
            } else {
                const div = document.createElement('div');
                div.className = 'simple-item' + (o.paid ? '' : ' unpaid');
                const paidIcon = o.paid ? '✅' : '💳';
                div.innerHTML = `<span><strong>${o.veh.plate}</strong> ${o.cli.name} ${paidIcon}</span> <span style="color:var(--success); font-weight:bold">${(o.totals?.total||0).toFixed(0)}€</span>`;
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
        document.getElementById('form-new').reset();
        document.getElementById('hist-msg').style.display = 'none';
        document.getElementById('photos-preview').innerHTML = '';
        this.tempPhotos = [];
        this.clearSig('new');
        this.nav('form');
    }

    async saveNewOrder(e) {
        e.preventDefault();
        const id = Date.now();
        const year = new Date().getFullYear();
        const count = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(year)).length + 1;
        
        const order = {
            id: id,
            invoice: `FAC-${year}-${String(count).padStart(3,'0')}`,
            createdAt: new Date().toISOString(),
            status: 'active',
            paid: false,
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
            photos: this.tempPhotos,
            timeLogs: [], 
            rate: 0, 
            mats: [], 
            totals: { labor:0, mat:0, base:0, iva:0, total:0, profit:0 },
            sig: this.canvasNew.toDataURL(), 
            safe: true
        };
        
        await this.saveOrderToFirebase(order);
        alert('Orden creada correctamente');
        this.nav('main');
    }

    // ============================================
    // DETALLE
    // ============================================
    openDetail(id) {
        this.currentId = id;
        const o = this.orders.find(x => x.id === id);
        if(!o) return;

        document.getElementById('d-id').innerText = o.invoice;
        document.getElementById('d-veh').innerText = `${o.veh.plate} | ${o.veh.brand} (${o.veh.km}km)`;
        document.getElementById('d-loc').innerText = `${o.cli.city||''} (${o.cli.prov||''})`;
        document.getElementById('d-cli').innerText = o.cli.name;
        document.getElementById('d-phone').innerText = o.cli.phone;
        document.getElementById('btn-finish').style.display = o.status === 'active' ? 'block' : 'none';
        document.getElementById('d-rate').value = o.rate || 0;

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
    // FOTOS
    // ============================================
    takePhoto() {
        document.getElementById('photo-input').click();
    }

    async handlePhoto(input) {
        if (!input.files || !input.files[0]) return;
        const file = input.files[0];
        
        try {
            const compressed = await this.compressImage(file, 800, 0.6);
            this.tempPhotos.push(compressed);
            this.renderTempPhotos();
        } catch (err) {
            alert('Error al procesar la imagen');
        }
        
        input.value = '';
    }

    compressImage(file, maxWidth, quality) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;
                    
                    if (width > maxWidth) {
                        height = (height * maxWidth) / width;
                        width = maxWidth;
                    }
                    
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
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
            `<div class="photo-thumb">
                <img src="${p}">
                <button type="button" class="remove-photo" onclick="app.removeTempPhoto(${i})">×</button>
            </div>`
        ).join('');
    }

    removeTempPhoto(i) {
        this.tempPhotos.splice(i, 1);
        this.renderTempPhotos();
    }

    // ============================================
    // DICTADO POR VOZ
    // ============================================
    voice(targetId) {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        
        if (!SpeechRecognition) {
            alert('Tu navegador no soporta dictado por voz. Usa Chrome en Android.');
            return;
        }

        if (!this.recognition) {
            this.recognition = new SpeechRecognition();
            this.recognition.lang = 'es-ES';
            this.recognition.continuous = false;
            this.recognition.interimResults = false;
        }

        const target = document.getElementById(targetId);
        const btn = document.querySelector(`[onclick="app.voice('${targetId}')"]`);
        
        this.recognition.onstart = () => { if (btn) btn.classList.add('recording'); };
        this.recognition.onresult = (e) => {
            const text = e.results[0][0].transcript;
            target.value += (target.value ? ' ' : '') + text;
            if (btn) btn.classList.remove('recording');
        };
        this.recognition.onerror = () => { if (btn) btn.classList.remove('recording'); };
        this.recognition.onend = () => { if (btn) btn.classList.remove('recording'); };

        try { this.recognition.start(); } catch (err) { console.error(err); }
    }

    // ============================================
    // TIEMPOS
    // ============================================
    async startTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if(!o.tempStart) { 
            o.tempStart = new Date().toISOString(); 
            await this.saveOrderToFirebase(o);
        }
        document.getElementById('btn-start').style.display = 'none';
        document.getElementById('btn-stop').style.display = 'flex';
    }

    async stopTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if(!o.tempStart) return;
        const start = new Date(o.tempStart); 
        const end = new Date();
        if (!o.timeLogs) o.timeLogs = [];
        o.timeLogs.push({ start: start.toISOString(), end: end.toISOString(), durationMs: end - start });
        delete o.tempStart; 
        await this.saveOrderToFirebase(o);
        document.getElementById('btn-start').style.display = 'flex';
        document.getElementById('btn-stop').style.display = 'none';
        this.renderTimeLogs(o.timeLogs); 
        this.calcCosts();
    }

    renderTimeLogs(logs) {
        const container = document.getElementById('time-logs-list'); 
        container.innerHTML = '';
        let totalMs = 0;
        [...(logs || [])].reverse().forEach(log => {
            totalMs += log.durationMs;
            const s = new Date(log.start); 
            const durMin = Math.round(log.durationMs / 60000);
            const div = document.createElement('div'); 
            div.className = 'log-item';
            div.innerHTML = `<span>${s.toLocaleDateString()} ${s.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</span> <strong>+${durMin} min</strong>`;
            container.appendChild(div);
        });
        const h = Math.floor(totalMs / 3600000); 
        const m = Math.round((totalMs % 3600000) / 60000);
        document.getElementById('total-hours-display').innerText = `${h}h ${m}m`;
        const o = this.orders.find(x => x.id === this.currentId); 
        if (o) o.totalHoursDecimal = totalMs / 3600000;
    }

    async finishOrder() {
        if(!confirm('¿Finalizar orden? Se habilitará la facturación.')) return;
        const o = this.orders.find(x => x.id === this.currentId); 
        o.status = 'completed'; 
        await this.saveOrderToFirebase(o);
        this.openDetail(this.currentId);
    }

    checkAndPdf() {
        const o = this.orders.find(x => x.id === this.currentId);
        if(o.status !== 'completed') { alert('⚠️ Debes finalizar la orden primero.'); return; }
        this.pdf('factura');
    }

    calcCosts() {
        const o = this.orders.find(x => x.id === this.currentId); 
        if(!o) return;
        o.rate = parseFloat(document.getElementById('d-rate').value) || 0;
        const hours = o.totalHoursDecimal || 0; 
        const labor = hours * o.rate;
        
        let matTotal = 0;
        let matCost = 0;
        document.querySelectorAll('.mat-row').forEach(r => { 
            const q = parseFloat(r.querySelector('.mq').value)||0;
            const p = parseFloat(r.querySelector('.mp').value)||0;
            const c = parseFloat(r.querySelector('.mc').value)||0;
            matTotal += q * p;
            matCost += q * c;
        });
        
        const base = labor + matTotal; 
        const iva = base * 0.21; 
        const total = base + iva;
        const profit = total - matCost;
        
        document.getElementById('t-labor').innerText = labor.toFixed(2)+'€';
        document.getElementById('t-mat').innerText = matTotal.toFixed(2)+'€';
        document.getElementById('t-base').innerText = base.toFixed(2)+'€';
        document.getElementById('t-iva').innerText = iva.toFixed(2)+'€';
        document.getElementById('t-total').innerText = total.toFixed(2)+'€';
        document.getElementById('t-profit').innerText = profit.toFixed(2)+'€';
        
        o.totals = {labor, mat:matTotal, cost:matCost, base, iva, total, profit};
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
            if(r.querySelector('.mn').value === item.n) { 
                r.querySelector('.mq').value = parseInt(r.querySelector('.mq').value) + 1; 
                found = true; 
            } 
        });
        if(!found) this.addMatRow(item.n, 1, item.p, item.c || 0);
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
        if(!o) return;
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
        alert('Cambios guardados');
    }

    // ============================================
    // HISTORIAL
    // ============================================
    checkHistory(plate) {
        plate = plate.toUpperCase().trim(); 
        if(!plate) return;
        const hist = this.orders.filter(o => o.veh && o.veh.plate === plate).sort((a,b) => b.id - a.id);
        if(hist.length > 0) {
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
        const hist = this.orders.filter(x => x.veh && x.veh.plate === o.veh.plate).sort((a,b) => b.id - a.id);
        document.getElementById('hist-content').innerHTML = hist.map(h => `
            <div style="border-bottom:1px solid #eee; padding:10px 0">
                <div style="display:flex; justify-content:space-between">
                    <strong>${new Date(h.createdAt).toLocaleDateString()}</strong> 
                    <span>${(h.totals?.total||0).toFixed(2)}€ ${h.paid?'✅':'💳'}</span>
                </div>
                <div style="font-size:13px; color:#666; margin-top:4px">${h.work}</div>
            </div>
        `).join('');
        document.getElementById('modal-hist').classList.add('show');
    }

    // ============================================
    // PDF
    // ============================================
    pdf(type) {
        const o = this.orders.find(x => x.id === this.currentId); 
        if(!o) return;
        const doc = new jsPDF(); 
        const s = this.settings; 
        const primaryColor = [37, 99, 235]; 
        
        doc.setFillColor(...primaryColor); 
        doc.rect(0, 0, 210, 40, 'F');
        doc.setTextColor(255, 255, 255);
        if(s.logo) { try { doc.addImage(s.logo, 'JPEG', 10, 5, 30, 30); } catch(e){} }
        doc.setFontSize(20); 
        doc.text(s.name || 'TALLER PRO', 50, 20);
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
        
        let y = 135;
        if(type === 'factura') {
            doc.setFillColor(...primaryColor); 
            doc.rect(10, y, 190, 10, 'F');
            doc.setTextColor(255, 255, 255); 
            doc.text('CONCEPTO', 15, y+7); 
            doc.text('TOTAL', 185, y+7, {align:'right'});
            y += 15; 
            doc.setTextColor(50, 50, 50);
            
            if(o.totals.labor > 0) { 
                doc.text('Mano de Obra', 15, y); 
                doc.text(o.totals.labor.toFixed(2)+' €', 185, y, {align:'right'}); 
                y += 10; 
            }
            (o.mats || []).forEach(m => { 
                if(y > 250) { doc.addPage(); y = 20; } 
                doc.text(`${m.n} (${m.q}ud)`, 15, y); 
                doc.text((m.q*m.p).toFixed(2)+' €', 185, y, {align:'right'}); 
                y += 10; 
            });
            
            y += 10; 
            doc.line(130, y, 200, y); 
            y += 8;
            doc.text('Base:', 130, y); 
            doc.text(o.totals.base.toFixed(2)+' €', 185, y, {align:'right'}); 
            y+=7;
            doc.text('IVA:', 130, y); 
            doc.text(o.totals.iva.toFixed(2)+' €', 185, y, {align:'right'});
            y += 10; 
            doc.setFillColor(...primaryColor); 
            doc.rect(130, y-5, 70, 12, 'F');
            doc.setTextColor(255, 255, 255); 
            doc.text('TOTAL: ' + o.totals.total.toFixed(2)+' €', 165, y+3, {align:'right'});
        }
        
        if(o.sig) doc.addImage(o.sig, 'PNG', 120, 240, 60, 30);
        doc.save(`${type}_${o.veh.plate}.pdf`);
    }

    wa() {
        const o = this.orders.find(x => x.id === this.currentId);
        let p = o.cli.phone.replace(/\D/g,''); 
        if(p.length===9) p = '34'+p;
        if(!p) { alert('Falta teléfono'); return; }
        const txt = `Hola ${o.cli.name}, soy ${this.settings.name}. Tu ${o.veh.plate} está listo. Total: ${o.totals.total.toFixed(2)}€. ¡Gracias!`;
        window.open(`https://wa.me/${p}?text=${encodeURIComponent(txt)}`, '_blank');
    }

    // ============================================
    // RESUMEN
    // ============================================
    renderSum() {
        const m = document.getElementById('sum-month').value; 
        if(!m) return;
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
            const paidIcon = o.paid ? '✅' : '💳';
            return `<div class="simple-item ${o.paid?'':'unpaid'}" onclick="app.togglePaidFromSummary(${o.id})">
                <span>${o.invoice} ${o.cli.name} ${paidIcon}</span> 
                <b>${(o.totals?.total||0).toFixed(2)}€</b>
            </div>`;
        }).join('');
    }

    async togglePaidFromSummary(id) {
        const o = this.orders.find(x => x.id === id);
        if (!o) return;
        o.paid = !o.paid;
        await this.saveOrderToFirebase(o);
        this.renderSum();
    }

    csv() {
        const m = document.getElementById('sum-month').value;
        const list = this.orders.filter(o => o.createdAt && o.createdAt.startsWith(m));
        let csv = 'Fecha,Factura,Cliente,Base,IVA,Total,Beneficio,Pagado\n';
        list.forEach(o => {
            csv += `${o.createdAt.split('T')[0]},${o.invoice},"${o.cli.name}",${(o.totals?.base||0).toFixed(2)},${(o.totals?.iva||0).toFixed(2)},${(o.totals?.total||0).toFixed(2)},${(o.totals?.profit||0).toFixed(2)},${o.paid?'Sí':'No'}\n`;
        });
        const blob = new Blob([csv], {type:'text/csv'});
        const a = document.createElement('a'); 
        a.href=URL.createObjectURL(blob); 
        a.download = `resumen_${m}.csv`; 
        a.click();
    }

    // ============================================
    // AJUSTES
    // ============================================
    loadSettingsUI() {
        const s = this.settings;
        ['name','nif','addr','phone','email'].forEach(k => {
            const el = document.getElementById(`set-${k}`);
            if (el) el.value = s[k]||'';
        });
        if(s.logo) { 
            document.getElementById('logo-prev').src = s.logo; 
            document.getElementById('logo-prev').style.display = 'inline-block'; 
        }
        this.renderSetCat();
    }

    upLogo(input) {
        if(input.files && input.files[0]) {
            const r = new FileReader();
            r.onload = e => { 
                this.settings.logo = e.target.result; 
                document.getElementById('logo-prev').src = e.target.result; 
                document.getElementById('logo-prev').style.display = 'inline-block'; 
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
        alert('Configuración guardada');
    }

    renderSetCat() {
        const list = document.getElementById('set-cat-list');
        if (!list) return;
        list.innerHTML = (this.settings.catalog || []).map((c,i) => 
            `<div class="cat-edit-item">
                <span><strong>${c.n}</strong></span>
                <span style="color:var(--primary)">${c.p}€</span>
                <span style="color:var(--text-light); font-size:11px">Coste: ${c.c||0}€</span>
                <button class="btn-clear" onclick="app.delCat(${i})">×</button>
            </div>`
        ).join('');
    }

    async addCat() {
        const n = document.getElementById('new-cat-n').value; 
        const p = parseFloat(document.getElementById('new-cat-p').value);
        const c = parseFloat(document.getElementById('new-cat-c').value) || 0;
        
        if(n && p) { 
            if (!this.settings.catalog) this.settings.catalog = [];
            this.settings.catalog.push({n, p, c}); 
            await this.saveSettingsToFirebase();
            this.renderSetCat(); 
            this.renderCatalogBtns(); 
            document.getElementById('new-cat-n').value='';
            document.getElementById('new-cat-p').value='';
            document.getElementById('new-cat-c').value='';
        }
    }

    async delCat(i) { 
        this.settings.catalog.splice(i,1); 
        await this.saveSettingsToFirebase();
        this.renderSetCat(); 
        this.renderCatalogBtns(); 
    }

    async backup() {
        const data = JSON.stringify({
            orders: this.orders, 
            settings: this.settings,
            exportDate: new Date().toISOString()
        });
        const blob = new Blob([data], {type:'application/json'});
        const a = document.createElement('a'); 
        a.href=URL.createObjectURL(blob); 
        a.download = `backup_taller_${new Date().toISOString().split('T')[0]}.json`; 
        a.click();
    }

    async restore(input) {
        if(!input.files[0]) return;
        if(!confirm('¿Restaurar copia? Se sobrescribirán los datos actuales.')) return;
        const r = new FileReader();
        r.onload = async (e) => {
            try {
                const d = JSON.parse(e.target.result);
                
                // Si Firebase está configurado, limpiar y restaurar en la nube
                if (firebaseConfig.apiKey !== "PEGA_AQUI_TU_API_KEY") {
                    const ordersSnap = await db.collection('orders').get();
                    const batch = db.batch();
                    ordersSnap.docs.forEach(doc => batch.delete(doc.ref));
                    await batch.commit();
                    
                    for (const order of (d.orders || [])) {
                        const orderData = { ...order };
                        const id = orderData.id;
                        delete orderData.id;
                        await db.collection('orders').doc(id.toString()).set(orderData);
                    }
                    
                    if (d.settings) {
                        await db.collection('settings').doc('main').set(d.settings);
                    }
                } else {
                    // Modo local
                    this.orders = d.orders || [];
                    this.settings = d.settings || this.settings;
                    this.saveToLocalStorage();
                }
                
                alert('✅ Copia restaurada correctamente');
                location.reload();
            } catch(err) { 
                alert('Error al leer el archivo: ' + err.message); 
            }
        };
        r.readAsText(input.files[0]);
    }
}

const app = new App();

// Registrar Service Worker
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' })
            .then((registration) => {
                console.log('✅ Service Worker registrado:', registration.scope);
            })
            .catch((error) => {
                console.error('❌ Error al registrar SW:', error);
            });
    });
}