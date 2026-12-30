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
let auth = null;
let storage = null;
let firebaseReady = false;

try {
    firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    auth = firebase.auth();
    storage = firebase.storage();
    firebaseReady = true;
    console.log('✅ Firebase Órdenes inicializado');
} catch (err) {
    console.error('❌ Firebase error:', err.message);
}

class App {
    constructor() {
        this.orders = [];
        this.settings = {
            catalog: [{n:'Box 1h', p:15, c:0}, {n:'Aceite 5L', p:38, c:20}, {n:'Filtro', p:12, c:5}],
            templates: [
                {name:'Vehículo listo', text:'Hola {nombre}, tu {matricula} ya está listo. Total: {total}€.'},
                {name:'Presupuesto', text:'Hola {nombre}, presupuesto para {matricula}: {total}€. ¿Aprobamos?'},
                {name:'Aprobación necesaria', text:'Hola {nombre}, necesitamos aprobación para {matricula}. Llámanos.'}
            ]
        };
        this.currentId = null;
        this.tempPhotos = [];
        this.recognition = null;
        this.recognitionRunning = false;
        this.userId = 'user_' + Date.now();
        this.canvasNew = null;
        this.ctxNew = null;
        this.runningTimer = null;
        this.MAX_PHOTOS = 5;
        this.editingOrderId = null;
        this.signatureScale = 1;
        this.signatureHasContent = false;
        this.sigImageLoading = false;
        this.signatureIsLoaded = false;
        this.signatureCssWidth = 0;
        this.signatureCssHeight = 0;
        this.signatureInitialized = false;
        this.firebaseLastSuccess = true;
        this.currentUser = null;
        this.ordersListener = null;
        this.settingsListener = null;
        this.formDirty = false;
        this.formLoading = false;
        
        // 🆕 INTEGRACIÓN STOCK
        this.stockProducts = [];
        this.stockCategories = [];
        this.stockWarehouses = [];
        this.stockMovements = [];
        this.stockProductsListener = null;
        this.stockCategoriesListener = null;
        this.stockWarehousesListener = null;
        this.stockMovementsListener = null;
        this.stockDataLoaded = false;
        this.allowNegativeStock = false; // Configurable
    }

    async init() {
        if (!firebaseReady) return;
        auth.onAuthStateChanged((user) => {
            if (user) {
                this.currentUser = user;
                console.log('✅ Usuario autenticado:', user.email);
                const userAvatar = document.getElementById('user-avatar');
                const userEmailDisplay = document.getElementById('user-email-display');
                if (userAvatar && userEmailDisplay) {
                    const email = user.email || '';
                    userAvatar.textContent = email.charAt(0).toUpperCase();
                    userEmailDisplay.textContent = email.split('@')[0];
                }
                document.getElementById('screen-login').classList.remove('active');
                document.getElementById('screen-main').classList.add('active');
                this.loadAppData();
            } else {
                this.currentUser = null;
                document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
                document.getElementById('screen-login').classList.add('active');
            }
        });
        
        document.addEventListener('input', (e) => {
            if (e.target.closest('#form-new') && !this.formLoading) {
                this.formDirty = true;
                this.updateDirtyBanner();
            }
        });
        
        window.addEventListener('resize', () => {
            if (this.signatureInitialized && document.getElementById('screen-form')?.classList.contains('active')) {
                this.signatureInitialized = false;
                this.initSignatureCanvas();
                if (this.editingOrderId) {
                    const o = this.orders.find(x => x.id === this.editingOrderId);
                    if (o?.sig) this.loadSigToCanvas(o.sig);
                }
            }
        });
    }

    updateDirtyBanner() {
        const banner = document.getElementById('dirty-banner');
        if (banner) {
            if (this.formDirty) banner.classList.add('show');
            else banner.classList.remove('show');
        }
    }

    async loadAppData() {
        try {
            this.loadFromLocalStorage();
            if (firebaseReady && db) {
                try {
                    await this.loadFromFirebase();
                    this.cleanupListeners();
                    this.setupRealtimeListeners();
                    this.firebaseLastSuccess = true;
                } catch (err) {
                    console.warn('⚠️ Firebase no disponible:', err.message);
                    this.firebaseLastSuccess = false;
                }
            }
            
            // 🆕 Cargar datos de stock
            await this.loadStockData();
            this.setupStockListeners();
            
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

    cleanupListeners() {
        if (this.ordersListener) { try { this.ordersListener(); } catch(e) {} this.ordersListener = null; }
        if (this.settingsListener) { try { this.settingsListener(); } catch(e) {} this.settingsListener = null; }
        // 🆕 Limpiar listeners de stock
        if (this.stockProductsListener) { try { this.stockProductsListener(); } catch(e) {} this.stockProductsListener = null; }
        if (this.stockCategoriesListener) { try { this.stockCategoriesListener(); } catch(e) {} this.stockCategoriesListener = null; }
        if (this.stockWarehousesListener) { try { this.stockWarehousesListener(); } catch(e) {} this.stockWarehousesListener = null; }
        if (this.stockMovementsListener) { try { this.stockMovementsListener(); } catch(e) {} this.stockMovementsListener = null; }
    }

    initSignatureCanvas() {
        if (this.signatureInitialized && this.canvasNew && this.signatureCssWidth > 0) {
            this.clearSig();
            return;
        }
        this.canvasNew = document.getElementById('sig-canvas-new');
        if (this.canvasNew) {
            this.ctxNew = this.canvasNew.getContext('2d');
            this.setupSignature();
            this.signatureInitialized = true;
        }
    }

    toggleAuthMode() {
        const loginForm = document.getElementById('login-form');
        const regForm = document.getElementById('register-form');
        if (loginForm.style.display === 'none') {
            loginForm.style.display = 'block';
            regForm.style.display = 'none';
        } else {
            loginForm.style.display = 'none';
            regForm.style.display = 'block';
        }
        document.getElementById('login-error').style.display = 'none';
        document.getElementById('reg-error').style.display = 'none';
    }

    async login() {
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;
        const errorEl = document.getElementById('login-error');
        if (!email || !password) { errorEl.innerText = '⚠️ Completa todos los campos'; errorEl.style.display = 'block'; return; }
        try {
            this.updateSync('syncing', 'Iniciando sesión...');
            await auth.signInWithEmailAndPassword(email, password);
        } catch (error) {
            console.error('Error login:', error);
            let msg = 'Error al iniciar sesión.';
            if (error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') msg = 'Correo o contraseña incorrectos.';
            else if (error.code === 'auth/invalid-email') msg = 'El formato del correo no es válido.';
            else if (error.code === 'auth/too-many-requests') msg = 'Demasiados intentos. Espera un momento.';
            errorEl.innerText = '❌ ' + msg;
            errorEl.style.display = 'block';
            this.updateSync('offline', 'Error de acceso');
        }
    }

    async register() {
        const email = document.getElementById('reg-email').value.trim();
        const password = document.getElementById('reg-password').value;
        const errorEl = document.getElementById('reg-error');
        if (!email || !password) { errorEl.innerText = '⚠️ Completa todos los campos'; errorEl.style.display = 'block'; return; }
        if (password.length < 6) { errorEl.innerText = '⚠️ La contraseña debe tener al menos 6 caracteres'; errorEl.style.display = 'block'; return; }
        try {
            this.updateSync('syncing', 'Creando cuenta...');
            await auth.createUserWithEmailAndPassword(email, password);
        } catch (error) {
            console.error('Error registro:', error);
            let msg = 'Error al crear la cuenta.';
            if (error.code === 'auth/email-already-in-use') msg = 'Este correo ya está registrado. Inicia sesión.';
            else if (error.code === 'auth/weak-password') msg = 'La contraseña es demasiado débil.';
            errorEl.innerText = '❌ ' + msg;
            errorEl.style.display = 'block';
            this.updateSync('offline', 'Error de registro');
        }
    }

    async logout() {
        if (!confirm('¿Cerrar sesión?')) return;
        try {
            this.cleanupListeners();
            this.currentId = null;
            this.editingOrderId = null;
            this.orders = [];
            this.tempPhotos = [];
            this.signatureInitialized = false;
            this.formDirty = false;
            this.stockProducts = [];
            this.stockCategories = [];
            this.stockWarehouses = [];
            this.stockMovements = [];
            this.stockDataLoaded = false;
            if (this.runningTimer) { clearInterval(this.runningTimer); this.runningTimer = null; }
            document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show'));
            localStorage.removeItem('taller_orders');
            localStorage.removeItem('taller_settings');
            await auth.signOut();
            this.updateSync('synced', '👋 Sesión cerrada');
        } catch (error) {
            console.error('Error logout:', error);
            alert('Error al cerrar sesión');
        }
    }

    checkRunningTimers() {
        const runningOrder = this.orders.find(o => o.runningSince);
        if (runningOrder && document.getElementById('screen-detail')?.classList.contains('active')) {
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
        
        this.ordersListener = db.collection('orders').onSnapshot((snap) => {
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
            if (document.getElementById('screen-main')?.classList.contains('active')) this.renderList();
            if (document.getElementById('screen-detail')?.classList.contains('active') && this.currentId) {
                const o = this.orders.find(x => x.id === this.currentId);
                if (o) { this.renderTimeLogs(o.timeLogs); this.updateRunningIndicator(o); }
            }
            if (document.getElementById('screen-summary')?.classList.contains('active')) this.renderSum();
            this.firebaseLastSuccess = true;
            this.updateSync('synced', 'Sincronizado ✓');
        }, (err) => {
            console.error('❌ Listener error:', err.message);
            this.firebaseLastSuccess = false;
            this.updateSync('offline', 'Sin conexión');
        });

        this.settingsListener = db.collection('settings').doc('main').onSnapshot((doc) => {
            if (doc.exists) {
                this.settings = {...this.settings, ...doc.data()};
                this.loadSettingsUI();
                this.renderCatalogBtns();
            }
        });
    }

    // ============================================
    // 🆕 INTEGRACIÓN STOCK - FUNCIONES PRINCIPALES
    // ============================================

    async loadStockData() {
        if (!firebaseReady || !db) return;
        try {
            const [productsSnap, catsSnap, whSnap, movSnap] = await Promise.all([
                db.collection('stock_products').get(),
                db.collection('stock_categories').get(),
                db.collection('stock_warehouses').get(),
                db.collection('stock_movements').orderBy('createdAt', 'desc').limit(200).get()
            ]);
            
            this.stockProducts = productsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
            this.stockCategories = catsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
            this.stockWarehouses = whSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(w => w.active !== false);
            this.stockMovements = movSnap.docs.map(d => ({ id: d.id, ...d.data() }));
            this.stockDataLoaded = true;
            
            console.log('📦 Stock cargado:', this.stockProducts.length, 'productos');
        } catch (err) {
            console.warn('⚠️ No se pudo cargar stock:', err.message);
        }
    }

    setupStockListeners() {
        if (!firebaseReady || !db) return;
        
        this.stockProductsListener = db.collection('stock_products').onSnapshot((snap) => {
            this.stockProducts = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            console.log('🔄 Stock actualizado:', this.stockProducts.length, 'productos');
            if (document.getElementById('screen-detail')?.classList.contains('active')) {
                this.refreshMaterialsStockInfo();
            }
        });
        
        this.stockCategoriesListener = db.collection('stock_categories').onSnapshot((snap) => {
            this.stockCategories = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        });
        
        this.stockWarehousesListener = db.collection('stock_warehouses').onSnapshot((snap) => {
            this.stockWarehouses = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(w => w.active !== false);
        });
        
        this.stockMovementsListener = db.collection('stock_movements')
            .orderBy('createdAt', 'desc').limit(200)
            .onSnapshot((snap) => {
                this.stockMovements = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            });
    }

    getProductTotalStock(product) {
        if (!product || !product.stockByWarehouse) return 0;
        return Object.values(product.stockByWarehouse).reduce((sum, qty) => sum + (qty || 0), 0);
    }

    getAvailableStockInWarehouse(product, warehouseId) {
        if (!product || !product.stockByWarehouse) return 0;
        return product.stockByWarehouse[warehouseId] || 0;
    }

    searchStockProducts() {
        const search = (document.getElementById('stock-search-input')?.value || '').toLowerCase().trim();
        const resultsDiv = document.getElementById('stock-search-results');
        if (!resultsDiv) return;
        
        if (!search) {
            resultsDiv.innerHTML = '';
            return;
        }
        
        const filtered = this.stockProducts.filter(p => {
            if (p.active === false) return false;
            return (p.name || '').toLowerCase().includes(search) ||
                   (p.code || '').toLowerCase().includes(search) ||
                   (p.reference || '').toLowerCase().includes(search) ||
                   (p.barcode || '').toLowerCase().includes(search);
        }).slice(0, 10);
        
        if (filtered.length === 0) {
            resultsDiv.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px; font-size:13px">No se encontraron productos</p>';
            return;
        }
        
        resultsDiv.innerHTML = filtered.map(p => {
            const totalStock = this.getProductTotalStock(p);
            const minStock = p.stockMin ?? p.minStock ?? 5;
            let stockClass = 'ok';
            if (totalStock === 0) stockClass = 'out';
            else if (totalStock <= minStock) stockClass = 'low';
            
            const category = this.stockCategories.find(c => c.id === p.categoryId);
            const mainPhoto = p.photos?.[0] || null;
            const warehouse = this.stockWarehouses.find(w => w.id === p.warehouseId);
            
            return `
                <div class="stock-result-item" onclick="app.addStockProduct('${p.id}')">
                    <div class="stock-result-photo">
                        ${mainPhoto ? `<img src="${mainPhoto}" alt="${p.name}">` : `<span class="photo-fallback">${category?.icon || '📦'}</span>`}
                    </div>
                    <div class="stock-result-info">
                        <div class="stock-result-name">${p.name}</div>
                        <div class="stock-result-meta">
                            <span class="stock-result-code">${p.code}</span>
                            ${p.brand ? `<span>${p.brand}</span>` : ''}
                            ${category ? `<span>${category.icon} ${category.name}</span>` : ''}
                        </div>
                        ${warehouse ? `<div class="stock-result-location">📍 ${warehouse.name}${p.location ? ' · ' + p.location : ''}</div>` : ''}
                    </div>
                    <div class="stock-result-stock">
                        <div class="stock-result-qty ${stockClass}">${totalStock}</div>
                        <div class="stock-result-price">${(p.priceSell || 0).toFixed(2)}€</div>
                    </div>
                </div>
            `;
        }).join('');
    }

    addStockProduct(productId) {
        const product = this.stockProducts.find(p => p.id === productId);
        if (!product) return;
        
        if (!product.warehouseId) {
            alert(`⚠️ ${product.name} no tiene almacén asignado.\n\nConfigura el almacén en la app de stock antes de usarlo en órdenes.`);
            return;
        }
        
        const totalStock = this.getProductTotalStock(product);
        
        if (totalStock === 0 && !this.allowNegativeStock) {
            if (!confirm(`⚠️ ${product.name} está SIN STOCK.\n\n¿Añadir de todos modos?`)) {
                return;
            }
        }
        
        const existingRow = Array.from(document.querySelectorAll('.mat-row')).find(row => {
            const productIdInput = row.querySelector('.m-product-id');
            return productIdInput && productIdInput.value === productId;
        });
        
        if (existingRow) {
            const qtyInput = existingRow.querySelector('.mq');
            const currentQty = parseInt(qtyInput.value) || 0;
            const newQty = currentQty + 1;
            
            if (newQty > totalStock && !this.allowNegativeStock) {
                if (!confirm(`⚠️ Stock insuficiente: hay ${totalStock} unidades y quieres ${newQty}.\n\n¿Continuar de todos modos?`)) {
                    return;
                }
            }
            
            qtyInput.value = newQty;
        } else {
            this.addMatRowFromStock(product);
        }
        
        document.getElementById('stock-search-input').value = '';
        const resultsDiv = document.getElementById('stock-search-results');
        if (resultsDiv) resultsDiv.innerHTML = '';
        
        this.calcCosts();
        this.refreshMaterialsStockInfo();
        
        if (navigator.vibrate) navigator.vibrate(50);
        this.updateSync('synced', `✅ ${product.name} añadido`);
    }

    addMatRowFromStock(product) {
        const d = document.createElement('div');
        d.className = 'mat-row with-stock';
        d.dataset.productId = product.id;
        
        const totalStock = this.getProductTotalStock(product);
        const warehouse = this.stockWarehouses.find(w => w.id === product.warehouseId);
        const locationText = warehouse ? `${warehouse.name}${product.location ? ' · ' + product.location : ''}` : (product.location || '');
        
        d.innerHTML = `
            <input type="hidden" class="m-product-id" value="${product.id}">
            <input type="hidden" class="m-warehouse-id" value="${product.warehouseId || ''}">
            <input class="mn" value="${product.name}" placeholder="Concepto" readonly style="background:var(--surface); cursor:not-allowed;">
            <input class="mq" type="number" value="1" min="0" oninput="app.calcCosts(); app.refreshMaterialsStockInfo()">
            <input class="mp" type="number" value="${product.priceSell || 0}" step="0.01" min="0" oninput="app.calcCosts()">
            <input class="mc" type="number" value="${product.priceBuy || 0}" step="0.01" min="0" oninput="app.calcCosts()" style="display:none">
            <button type="button" class="btn-clear" onclick="this.parentElement.remove(); app.calcCosts(); app.refreshMaterialsStockInfo()">×</button>
            <div class="mat-row-stock-info">
                <span>📦 Stock: <strong>${totalStock}</strong></span>
                <span>💰 ${(product.priceSell || 0).toFixed(2)}€</span>
                ${locationText ? `<span>📍 ${locationText}</span>` : ''}
            </div>
        `;
        
        document.getElementById('mat-list').appendChild(d);
    }

    refreshMaterialsStockInfo() {
        document.querySelectorAll('.mat-row.with-stock').forEach(row => {
            const productIdInput = row.querySelector('.m-product-id');
            if (!productIdInput) return;
            
            const productId = productIdInput.value;
            const product = this.stockProducts.find(p => p.id === productId);
            if (!product) return;
            
            const qtyInput = row.querySelector('.mq');
            const usedQty = parseInt(qtyInput?.value) || 0;
            const totalStock = this.getProductTotalStock(product);
            
            const stockInfo = row.querySelector('.mat-row-stock-info strong');
            if (stockInfo) {
                stockInfo.textContent = totalStock;
                const minStock = product.stockMin ?? product.minStock ?? 5;
                if (totalStock === 0) {
                    stockInfo.className = 'mat-row-stock-warning';
                    stockInfo.style.color = 'var(--danger)';
                } else if (totalStock <= minStock) {
                    stockInfo.className = 'mat-row-stock-warning';
                    stockInfo.style.color = 'var(--warning)';
                } else {
                    stockInfo.className = '';
                    stockInfo.style.color = 'var(--success)';
                }
            }
            
            const existingAlert = row.querySelector('.stock-alert-banner');
            if (existingAlert) existingAlert.remove();
            
            if (usedQty > totalStock && totalStock > 0) {
                const alertDiv = document.createElement('div');
                alertDiv.className = 'stock-alert-banner critical';
                alertDiv.innerHTML = `
                    <span class="stock-alert-icon">⚠️</span>
                    <span class="stock-alert-text">
                        Stock insuficiente: pides <strong>${usedQty}</strong> pero solo hay <strong>${totalStock}</strong>
                    </span>
                `;
                row.appendChild(alertDiv);
            } else if (totalStock === 0) {
                const alertDiv = document.createElement('div');
                alertDiv.className = 'stock-alert-banner';
                alertDiv.innerHTML = `
                    <span class="stock-alert-icon">🚫</span>
                    <span class="stock-alert-text">
                        Producto sin stock. Se añadirá como material manual.
                    </span>
                `;
                row.appendChild(alertDiv);
            }
        });
    }

    async scanStockProduct() {
        if (typeof Html5Qrcode === 'undefined') {
            alert('⚠️ El escáner no está disponible. Verifica tu conexión.');
            return;
        }
        const modal = document.getElementById('modal-stock-scanner');
        if (modal) modal.classList.add('show');
        
        try {
            if (this.stockScanner) await this.stockScanner.clear();
            this.stockScanner = new Html5Qrcode("stock-scanner-reader");
            const config = { fps: 10, qrbox: { width: 250, height: 150 }, aspectRatio: 1.0 };
            await this.stockScanner.start({ facingMode: "environment" }, config, (decodedText) => this.onStockBarcodeScanned(decodedText), () => {});
        } catch (err) {
            console.error('Error escáner:', err);
            if (err.name === 'NotAllowedError' || (err.message && err.message.includes('Permission'))) {
                alert('⚠️ Permiso de cámara denegado. Actívalo en los ajustes.');
            } else {
                alert('No se pudo acceder a la cámara. Usa el campo de texto manual.');
            }
        }
    }

    async closeStockScanner() {
        if (this.stockScanner) {
            try { await this.stockScanner.stop(); await this.stockScanner.clear(); } catch (e) {}
            this.stockScanner = null;
        }
        const modal = document.getElementById('modal-stock-scanner');
        if (modal) modal.classList.remove('show');
        const input = document.getElementById('stock-scanner-manual-input');
        if (input) input.value = '';
    }

    async onStockBarcodeScanned(code) {
        if (navigator.vibrate) navigator.vibrate(100);
        await this.closeStockScanner();
        
        const product = this.stockProducts.find(p => p.barcode === code);
        
        if (product) {
            this.addStockProduct(product.id);
        } else {
            const searchInput = document.getElementById('stock-search-input');
            if (searchInput) {
                searchInput.value = code;
                this.searchStockProducts();
            }
            alert(`📷 Código: ${code}\n\nNo se encontró producto. Puedes crearlo en la app de Stock.`);
        }
    }

    handleStockManualScan() {
        const input = document.getElementById('stock-scanner-manual-input');
        const code = input?.value.trim();
        if (code) this.onStockBarcodeScanned(code);
    }

    // ============================================
    // 🆕 GESTIÓN DE STOCK EN ÓRDENES
    // ============================================

    async updateStockFromOrder(order, previousMats = null) {
        if (!order.mats || order.mats.length === 0) return;
        if (!firebaseReady || !db) return;
        
        try {
            const matsToProcess = [];
            
            if (previousMats) {
                const prevMap = {};
                previousMats.forEach(m => {
                    if (m.productId) prevMap[m.productId] = (prevMap[m.productId] || 0) + (parseInt(m.q) || 0);
                });
                const newMap = {};
                order.mats.forEach(m => {
                    if (m.productId) newMap[m.productId] = (newMap[m.productId] || 0) + (parseInt(m.q) || 0);
                });
                const allProductIds = new Set([...Object.keys(prevMap), ...Object.keys(newMap)]);
                allProductIds.forEach(productId => {
                    const prevQty = prevMap[productId] || 0;
                    const newQty = newMap[productId] || 0;
                    const diff = newQty - prevQty;
                    if (diff !== 0) matsToProcess.push({ productId, quantity: diff });
                });
            } else {
                const qtyMap = {};
                order.mats.forEach(m => {
                    if (m.productId) qtyMap[m.productId] = (qtyMap[m.productId] || 0) + (parseInt(m.q) || 0);
                });
                Object.entries(qtyMap).forEach(([productId, qty]) => {
                    if (qty > 0) matsToProcess.push({ productId, quantity: qty });
                });
            }
            
            for (const { productId, quantity } of matsToProcess) {
                const product = this.stockProducts.find(p => p.id === productId);
                if (!product) {
                    console.warn(`⚠️ Producto ${productId} no encontrado en stock`);
                    continue;
                }
                
                const warehouseId = product.warehouseId;
                if (!warehouseId) {
                    console.warn(`⚠️ Producto ${product.name} sin almacén`);
                    continue;
                }
                
                const currentStock = product.stockByWarehouse?.[warehouseId] || 0;
                const newStock = Math.max(0, currentStock - quantity);
                
                const stockByWarehouse = { ...(product.stockByWarehouse || {}) };
                stockByWarehouse[warehouseId] = newStock;
                
                await db.collection('stock_products').doc(productId).update({
                    stockByWarehouse: stockByWarehouse,
                    updatedAt: new Date().toISOString()
                });
                
                await db.collection('stock_movements').add({
                    productId: productId,
                    warehouseId: warehouseId,
                    type: quantity > 0 ? 'out' : 'in',
                    quantity: -quantity,
                    previousStock: currentStock,
                    newStock: newStock,
                    reason: 'sale',
                    notes: `Orden ${order.invoice} - ${order.cli?.name || 'Cliente'}`,
                    orderId: order.id,
                    orderInvoice: order.invoice,
                    priceUnit: parseFloat(product.priceSell) || 0,
                    userId: this.currentUser?.uid,
                    createdAt: new Date().toISOString()
                });
                
                console.log(`✅ Stock actualizado: ${product.name} ${quantity > 0 ? '-' : '+'}${Math.abs(quantity)}`);
            }
            
            await this.loadStockData();
            
        } catch (err) {
            console.error('Error actualizando stock:', err);
        }
    }

    async restoreStockFromOrder(order) {
        if (!order.mats || order.mats.length === 0) return;
        if (!firebaseReady || !db) return;
        
        try {
            for (const mat of order.mats) {
                if (!mat.productId) continue;
                
                const product = this.stockProducts.find(p => p.id === mat.productId);
                if (!product) continue;
                
                const warehouseId = mat.warehouseId || product.warehouseId;
                if (!warehouseId) continue;
                
                const qty = parseInt(mat.q) || 0;
                if (qty <= 0) continue;
                
                const currentStock = product.stockByWarehouse?.[warehouseId] || 0;
                const newStock = currentStock + qty;
                
                const stockByWarehouse = { ...(product.stockByWarehouse || {}) };
                stockByWarehouse[warehouseId] = newStock;
                
                await db.collection('stock_products').doc(mat.productId).update({
                    stockByWarehouse: stockByWarehouse,
                    updatedAt: new Date().toISOString()
                });
                
                await db.collection('stock_movements').add({
                    productId: mat.productId,
                    warehouseId: warehouseId,
                    type: 'in',
                    quantity: qty,
                    previousStock: currentStock,
                    newStock: newStock,
                    reason: 'return',
                    notes: `Restaurado - Orden ${order.invoice}`,
                    orderId: order.id,
                    orderInvoice: order.invoice,
                    priceUnit: parseFloat(product.priceSell) || 0,
                    userId: this.currentUser?.uid,
                    createdAt: new Date().toISOString()
                });
                
                console.log(`↩️ Stock restaurado: ${product.name} +${qty}`);
            }
            
            await this.loadStockData();
            
        } catch (err) {
            console.error('Error restaurando stock:', err);
        }
    }

    async getLinkedOrders(productId) {
        if (!firebaseReady || !db) return [];
        try {
            const snap = await db.collection('orders')
                .where('mats', 'array-contains', { productId: productId })
                .get();
            return snap.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (err) {
            console.warn('No se pudieron obtener órdenes vinculadas:', err);
            return [];
        }
    }

    // ============================================
    // FIN INTEGRACIÓN STOCK
    // ============================================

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
        if (!firebaseReady || !db) return { success: true, localOnly: true };
        const data = { ...order };
        const id = data.id;
        delete data.id;
        data.lastModified = new Date().toISOString();
        data.modifiedBy = this.currentUser ? this.currentUser.uid : this.userId;
        try {
            this.updateSync('syncing', 'Sincronizando...');
            await db.collection('orders').doc(id.toString()).set(data);
            this.firebaseLastSuccess = true;
            this.updateSync('synced', '✓ Sincronizado');
            return { success: true, localOnly: false };
        } catch (e) {
            console.error('❌ Error Firebase:', e.message);
            this.firebaseLastSuccess = false;
            this.updateSync('offline', 'Guardado local');
            return { success: false, localOnly: true, error: e.message };
        }
    }

    async saveSettingsToFirebase() {
        this.saveToLocalStorage();
        if (!firebaseReady || !db) return { success: true, localOnly: true };
        try {
            await db.collection('settings').doc('main').set(this.settings);
            this.firebaseLastSuccess = true;
            return { success: true, localOnly: false };
        } catch (e) {
            console.error('Error settings:', e.message);
            this.firebaseLastSuccess = false;
            return { success: false, localOnly: true, error: e.message };
        }
    }

    setupSignature() {
        if (!this.canvasNew) return;
        const canvas = this.canvasNew;
        const rect = canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
            setTimeout(() => this.setupSignature(), 100);
            return;
        }
        const ctx = canvas.getContext('2d');
        this.ctxNew = ctx;
        const dpr = window.devicePixelRatio || 1;
        const scale = Math.min(dpr, 2);
        canvas.width = rect.width * scale;
        canvas.height = rect.height * scale;
        ctx.scale(scale, scale);
        this.signatureScale = scale;
        this.signatureHasContent = false;
        this.signatureIsLoaded = false;
        this.signatureCssWidth = rect.width;
        this.signatureCssHeight = rect.height;
        this.drawSignaturePlaceholder();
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
            if (!this.signatureHasContent && !this.signatureIsLoaded) {
                ctx.clearRect(0, 0, this.signatureCssWidth, this.signatureCssHeight);
                const container = canvas.closest('.sig-container');
                if (container) container.classList.add('has-signature');
            }
            if (this.signatureIsLoaded) {
                ctx.clearRect(0, 0, this.signatureCssWidth, this.signatureCssHeight);
                this.signatureIsLoaded = false;
                this.updateSync('synced', '🗑️ Firma anterior borrada');
            }
            drawing = true; 
            this.signatureHasContent = true;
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

    drawSignaturePlaceholder() {
        if (!this.ctxNew || !this.canvasNew) return;
        const ctx = this.ctxNew;
        const container = this.canvasNew.closest('.sig-container');
        if (container) container.classList.remove('has-signature');
        ctx.save();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '14px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✍️ Firma aquí', this.signatureCssWidth / 2, this.signatureCssHeight / 2);
        ctx.restore();
    }

    clearSig() {
        if (this.ctxNew && this.canvasNew && this.signatureCssWidth > 0) {
            this.ctxNew.clearRect(0, 0, this.signatureCssWidth, this.signatureCssHeight);
            this.signatureHasContent = false;
            this.signatureIsLoaded = false;
            this.sigImageLoading = false;
            this.drawSignaturePlaceholder();
        }
    }

    loadSigToCanvas(dataUrl) {
        if (!this.ctxNew || !this.canvasNew || !dataUrl || this.signatureCssWidth === 0) return;
        this.sigImageLoading = true;
        this.signatureIsLoaded = true;
        const img = new Image();
        img.onload = () => {
            if (!this.sigImageLoading) return;
            const ctx = this.ctxNew;
            ctx.clearRect(0, 0, this.signatureCssWidth, this.signatureCssHeight);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, this.signatureCssWidth, this.signatureCssHeight);
            ctx.drawImage(img, 0, 0, this.signatureCssWidth, this.signatureCssHeight);
            this.signatureHasContent = true;
            this.sigImageLoading = false;
            const container = this.canvasNew.closest('.sig-container');
            if (container) container.classList.add('has-signature');
        };
        img.onerror = () => { 
            this.sigImageLoading = false;
            this.signatureIsLoaded = false;
        };
        img.src = dataUrl;
    }

    exportSignature() {
        if (!this.canvasNew || !this.signatureHasContent) return '';
        try {
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = 600;
            tempCanvas.height = 225;
            const tempCtx = tempCanvas.getContext('2d');
            tempCtx.fillStyle = '#ffffff';
            tempCtx.fillRect(0, 0, 600, 225);
            tempCtx.imageSmoothingEnabled = true;
            tempCtx.imageSmoothingQuality = 'high';
            tempCtx.drawImage(this.canvasNew, 0, 0, 600, 225);
            const dataUrl = tempCanvas.toDataURL('image/png');
            return dataUrl.length < 100 ? '' : dataUrl;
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
            valid = "TRWAGMYFPDXBNJZSQVHLCKE"[parseInt(value.substring(0, 8)) % 23] === value.substring(8);
        } else if (nieRegex.test(value)) {
            const nieMap = {X:'0', Y:'1', Z:'2'};
            valid = "TRWAGMYFPDXBNJZSQVHLCKE"[parseInt(nieMap[value[0]] + value.substring(1, 8)) % 23] === value.substring(8);
        } else if (cifRegex.test(value)) {
            valid = true;
        }
        if (errorDiv) errorDiv.style.display = valid ? 'none' : 'block';
        return valid;
    }

    validatePhone(input) {
        const value = input.value.trim();
        const errorDiv = document.getElementById('phone-error');
        if (!value) { if (errorDiv) errorDiv.style.display = 'none'; return true; }
        const digits = value.replace(/\D/g, '');
        const valid = digits.length >= 9 && digits.length <= 15;
        if (errorDiv) errorDiv.style.display = valid ? 'none' : 'block';
        return valid;
    }

    toggleInsuranceFields() {
        const active = document.getElementById('f-insurance-active').checked;
        const fields = document.getElementById('insurance-fields');
        const card = fields?.closest('.card-insurance');
        if (fields) fields.style.display = active ? 'block' : 'none';
        if (card) {
            if (active) card.classList.add('active');
            else card.classList.remove('active');
        }
        if (!this.formLoading) {
            this.formDirty = true;
            this.updateDirtyBanner();
        }
    }

    toggleDeductibleAmount() {
        const hasDeductible = document.getElementById('f-ins-has-deductible').checked;
        const section = document.getElementById('deductible-amount-section');
        if (section) section.style.display = hasDeductible ? 'block' : 'none';
        if (!this.formLoading) {
            this.formDirty = true;
            this.updateDirtyBanner();
        }
    }

    getInsuranceData() {
        const active = document.getElementById('f-insurance-active').checked;
        if (!active) {
            return { active: false, company: '', policy: '', claimNumber: '', adjuster: '', adjusterPhone: '', hasDeductible: false, deductibleAmount: 0, notes: '' };
        }
        return {
            active: true,
            company: document.getElementById('f-ins-company').value.trim(),
            policy: document.getElementById('f-ins-policy').value.trim(),
            claimNumber: document.getElementById('f-ins-claim').value.trim(),
            adjuster: document.getElementById('f-ins-adjuster').value.trim(),
            adjusterPhone: document.getElementById('f-ins-adjuster-phone').value.trim(),
            hasDeductible: document.getElementById('f-ins-has-deductible').checked,
            deductibleAmount: parseFloat(document.getElementById('f-ins-deductible-amount').value) || 0,
            notes: document.getElementById('f-ins-notes').value.trim()
        };
    }

    fillInsuranceData(insurance) {
        const ins = insurance || {};
        const active = ins.active || false;
        const activeCheckbox = document.getElementById('f-insurance-active');
        if (activeCheckbox) activeCheckbox.checked = active;
        this.toggleInsuranceFields();
        if (active) {
            const fields = {
                'f-ins-company': ins.company || '',
                'f-ins-policy': ins.policy || '',
                'f-ins-claim': ins.claimNumber || '',
                'f-ins-adjuster': ins.adjuster || '',
                'f-ins-adjuster-phone': ins.adjusterPhone || '',
                'f-ins-notes': ins.notes || ''
            };
            Object.entries(fields).forEach(([id, value]) => {
                const el = document.getElementById(id);
                if (el) el.value = value;
            });
            const hasDeductible = document.getElementById('f-ins-has-deductible');
            if (hasDeductible) hasDeductible.checked = ins.hasDeductible || false;
            this.toggleDeductibleAmount();
            const deductibleAmount = document.getElementById('f-ins-deductible-amount');
            if (deductibleAmount) deductibleAmount.value = ins.deductibleAmount || '';
        }
    }

    editInsurance() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.status === 'completed') {
            alert('⚠️ No se puede editar el seguro de una orden finalizada. Primero pulsa "🔄 Reabrir".');
            return;
        }
        this.editingOrderId = o.id;
        this.formDirty = false;
        document.getElementById('form-title').innerText = `✏️ Editar Seguro - ${o.invoice}`;
        document.getElementById('form-submit-btn').innerText = '💾 Guardar Seguro';
        document.getElementById('edit-banner').classList.add('show');
        this.updateDirtyBanner();
        this.formLoading = true;
        document.getElementById('f-plate').value = o.veh?.plate || '';
        document.getElementById('f-brand').value = o.veh?.brand || '';
        document.getElementById('f-km').value = o.veh?.km || '';
        document.getElementById('f-name').value = o.cli?.name || '';
        document.getElementById('f-nif').value = o.cli?.nif || '';
        document.getElementById('f-phone').value = o.cli?.phone || '';
        document.getElementById('f-addr').value = o.cli?.addr || '';
        document.getElementById('f-city').value = o.cli?.city || '';
        document.getElementById('f-cp').value = o.cli?.cp || '';
        document.getElementById('f-prov').value = o.cli?.prov || '';
        document.getElementById('f-urgent').checked = o.urgent || false;
        document.getElementById('f-work').value = o.work || '';
        document.getElementById('f-notes').value = o.notes || '';
        document.getElementById('f-safe').checked = o.safe !== false;
        this.fillInsuranceData(o.insurance);
        this.tempPhotos = [...(o.photos || [])];
        this.renderTempPhotos();
        const hist = document.getElementById('hist-msg'); if (hist) hist.style.display = 'none';
        const dup = document.getElementById('dup-msg'); if (dup) dup.style.display = 'none';
        const nifErr = document.getElementById('nif-error'); if (nifErr) nifErr.style.display = 'none';
        const phoneErr = document.getElementById('phone-error'); if (phoneErr) phoneErr.style.display = 'none';
        const catSearch = document.getElementById('catalog-search'); if (catSearch) catSearch.value = '';
        const stockSearch = document.getElementById('stock-search-input'); if (stockSearch) stockSearch.value = '';
        this.nav('form');
        setTimeout(() => {
            this.initSignatureCanvas();
            if (o.sig) this.loadSigToCanvas(o.sig);
            else this.clearSig();
            setTimeout(() => { this.formLoading = false; }, 200);
        }, 100);
    }

    nav(screen) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        const target = document.getElementById(`screen-${screen}`);
        if (target) target.classList.add('active');
        window.scrollTo(0, 0);
        if (screen === 'main') this.renderList();
        if (screen === 'summary') this.renderSum();
        if (screen === 'annual') this.renderAnnual();
        const manualModal = document.getElementById('modal-manual-time');
        if (manualModal && screen !== 'detail') manualModal.classList.remove('show');
    }

    renderList(filter = '') {
        const act = document.getElementById('list-active');
        const done = document.getElementById('list-done');
        if (!act || !done) return;
        act.innerHTML = ''; done.innerHTML = '';
        const f = this.orders.filter(o => {
            if (!filter) return true;
            const search = filter.toLowerCase();
            return (o.cli?.name?.toLowerCase().includes(search)) ||
                   (o.veh?.plate?.toLowerCase().includes(search)) ||
                   (o.invoice?.toLowerCase().includes(search)) ||
                   (o.work?.toLowerCase().includes(search)) ||
                   (o.notes?.toLowerCase().includes(search)) ||
                   (o.insurance?.company?.toLowerCase().includes(search) || false);
        }).sort((a,b) => {
            if (a.urgent && !b.urgent) return -1;
            if (!a.urgent && b.urgent) return 1;
            return b.id - a.id;
        });

        const countBadge = document.getElementById('count-active-badge');
        const activeCount = this.orders.filter(o => o.status === 'active').length;
        if (countBadge) countBadge.innerText = activeCount;

        const activeOrders = f.filter(o => o.status === 'active');
        const doneOrders = f.filter(o => o.status !== 'active');
        const isSearching = filter.trim() !== '';

        if (activeOrders.length === 0) {
            act.innerHTML = `<div class="empty-state-premium"><div class="empty-icon-wrapper"><div class="empty-icon">📋</div></div><h3 class="empty-title">${isSearching ? 'Sin resultados' : 'Sin órdenes activas'}</h3><p class="empty-description">${isSearching ? 'Prueba con otro término de búsqueda' : 'Crea tu primera orden de reparación para empezar'}</p>${!isSearching ? '<button class="empty-cta" onclick="app.newOrder()">+ Crear Orden</button>' : ''}</div>`;
        } else {
            activeOrders.forEach(o => {
                const div = document.createElement('div');
                const hasInsurance = o.insurance?.active;
                div.className = 'order-card-premium' + (o.urgent ? ' urgent' : '') + (hasInsurance ? ' insurance' : '');
                const initials = (o.cli?.name || '??').split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
                const workPreview = (o.work || '').substring(0, 50);
                const timeInfo = o.totalHoursDecimal ? `${o.totalHoursDecimal.toFixed(1)}h` : '0h';
                div.innerHTML = `
                    <div class="order-card-top">
                        <div class="order-avatar">${initials}</div>
                        <div class="order-main-info">
                            <div class="order-plate">${o.veh?.plate || ''}</div>
                            <div class="order-client">${o.cli?.name || ''}</div>
                        </div>
                        <div class="order-meta">
                            ${o.urgent ? '<span class="urgent-badge">⚡</span>' : ''}
                            ${hasInsurance ? '<span class="insurance-badge">🛡️</span>' : ''}
                            <span class="order-time">${timeInfo}</span>
                        </div>
                    </div>
                    <div class="order-card-bottom">
                        <p class="order-work-preview">${workPreview}${workPreview.length >= 50 ? '...' : ''}</p>
                    </div>
                `;
                div.onclick = () => this.openDetail(o.id);
                act.appendChild(div);
            });
        }

        if (doneOrders.length === 0) {
            done.innerHTML = `<div class="empty-state-premium empty-state-compact"><div class="empty-icon-wrapper small"><div class="empty-icon">📂</div></div><h3 class="empty-title small">${isSearching ? 'Sin resultados' : 'Historial vacío'}</h3><p class="empty-description small">${isSearching ? 'Prueba con otro término' : 'Las órdenes finalizadas aparecerán aquí'}</p></div>`;
        } else {
            doneOrders.forEach(o => {
                const div = document.createElement('div');
                div.className = 'simple-item-premium' + (o.paid ? ' paid' : ' unpaid') + (o.urgent ? ' urgent' : '');
                const initials = (o.cli?.name || '??').split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
                div.innerHTML = `
                    <div class="simple-item-left">
                        <div class="simple-avatar">${initials}</div>
                        <div class="simple-info">
                            <div class="simple-plate">${o.veh?.plate || ''}</div>
                            <div class="simple-client">${o.cli?.name || ''}</div>
                        </div>
                    </div>
                    <div class="simple-item-right">
                        <div class="simple-amount">${(o.totals?.total||0).toFixed(0)}€</div>
                        <div class="simple-status">${o.paid ? '<span class="status-paid">Pagado</span>' : '<span class="status-pending">Pendiente</span>'}</div>
                    </div>
                `;
                div.onclick = () => this.openDetail(o.id);
                done.appendChild(div);
            });
        }
    }

    search() { this.renderList(document.getElementById('searchInput').value); }

    cancelForm() {
        if (this.formDirty) {
            if (!confirm('⚠️ Tienes cambios sin guardar. ¿Salir de todos modos?')) return;
        }
        if (this.editingOrderId) {
            const orderId = this.editingOrderId;
            this.editingOrderId = null;
            this.formDirty = false;
            document.getElementById('edit-banner').classList.remove('show');
            this.updateDirtyBanner();
            this.openDetail(orderId);
        } else {
            this.formDirty = false;
            this.updateDirtyBanner();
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

    async editOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o || o.status === 'completed') {
            alert('⚠️ No se puede editar una orden finalizada. Primero pulsa "🔄 Reabrir".');
            return;
        }
        await this.ensureStockLoaded();
        this.editingOrderId = o.id;
        this.formDirty = false;
        document.getElementById('form-title').innerText = `✏️ Editar ${o.invoice}`;
        document.getElementById('form-submit-btn').innerText = '💾 Guardar Cambios';
        document.getElementById('edit-banner').classList.add('show');
        this.updateDirtyBanner();
        this.formLoading = true;
        document.getElementById('f-plate').value = o.veh?.plate || '';
        document.getElementById('f-brand').value = o.veh?.brand || '';
        document.getElementById('f-km').value = o.veh?.km || '';
        document.getElementById('f-name').value = o.cli?.name || '';
        document.getElementById('f-nif').value = o.cli?.nif || '';
        document.getElementById('f-phone').value = o.cli?.phone || '';
        document.getElementById('f-addr').value = o.cli?.addr || '';
        document.getElementById('f-city').value = o.cli?.city || '';
        document.getElementById('f-cp').value = o.cli?.cp || '';
        document.getElementById('f-prov').value = o.cli?.prov || '';
        document.getElementById('f-urgent').checked = o.urgent || false;
        document.getElementById('f-work').value = o.work || '';
        document.getElementById('f-notes').value = o.notes || '';
        document.getElementById('f-safe').checked = o.safe !== false;
        this.fillInsuranceData(o.insurance);
        this.tempPhotos = [...(o.photos || [])];
        this.renderTempPhotos();
        const hist = document.getElementById('hist-msg'); if (hist) hist.style.display = 'none';
        const dup = document.getElementById('dup-msg'); if (dup) dup.style.display = 'none';
        const nifErr = document.getElementById('nif-error'); if (nifErr) nifErr.style.display = 'none';
        const phoneErr = document.getElementById('phone-error'); if (phoneErr) phoneErr.style.display = 'none';
        const catSearch = document.getElementById('catalog-search'); if (catSearch) catSearch.value = '';
        const stockSearch = document.getElementById('stock-search-input'); if (stockSearch) stockSearch.value = '';
        this.nav('form');
        setTimeout(() => {
            this.initSignatureCanvas();
            if (o.sig) this.loadSigToCanvas(o.sig);
            else this.clearSig();
            setTimeout(() => { this.formLoading = false; }, 200);
        }, 100);
    }

    async newOrder() {
        await this.ensureStockLoaded();
        this.editingOrderId = null;
        this.formDirty = false;
        document.getElementById('form-title').innerText = 'Nueva Reparación';
        document.getElementById('form-submit-btn').innerText = 'Crear Orden';
        document.getElementById('edit-banner').classList.remove('show');
        this.updateDirtyBanner();
        this.formLoading = true;
        const form = document.getElementById('form-new'); if (form) form.reset();
        const hist = document.getElementById('hist-msg'); if (hist) hist.style.display = 'none';
        const dup = document.getElementById('dup-msg'); if (dup) dup.style.display = 'none';
        const photos = document.getElementById('photos-preview'); if (photos) photos.innerHTML = '';
        const nifErr = document.getElementById('nif-error'); if (nifErr) nifErr.style.display = 'none';
        const phoneErr = document.getElementById('phone-error'); if (phoneErr) phoneErr.style.display = 'none';
        const stockSearch = document.getElementById('stock-search-input'); if (stockSearch) stockSearch.value = '';
        const stockResults = document.getElementById('stock-search-results'); if (stockResults) stockResults.innerHTML = '';
        this.tempPhotos = [];
        const insActive = document.getElementById('f-insurance-active');
        if (insActive) insActive.checked = false;
        this.toggleInsuranceFields();
        this.nav('form');
        setTimeout(() => {
            this.initSignatureCanvas();
            this.clearSig();
            setTimeout(() => { this.formLoading = false; }, 200);
        }, 100);
    }

    async ensureStockLoaded() {
        if (!this.stockDataLoaded) {
            await this.loadStockData();
        }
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
            
            const nifInput = document.getElementById('f-nif');
            if (!this.validateNIF(nifInput)) {
                alert('⚠️ El NIF/CIF no es válido. Corrígelo antes de continuar.');
                nifInput.focus();
                return;
            }
            
            const phoneInput = document.getElementById('f-phone');
            if (!this.validatePhone(phoneInput)) {
                alert('⚠️ El teléfono no parece válido. Debe tener al menos 9 dígitos.');
                phoneInput.focus();
                return;
            }
            
            const insuranceActive = document.getElementById('f-insurance-active').checked;
            let insuranceData = null;
            if (insuranceActive) {
                const company = document.getElementById('f-ins-company').value.trim();
                const policy = document.getElementById('f-ins-policy').value.trim();
                if (!company || !policy) {
                    alert('⚠️ Si la reparación es por seguro, debes indicar la compañía y el número de póliza.');
                    return;
                }
                insuranceData = this.getInsuranceData();
            }
            
            const mats = [];
            document.querySelectorAll('.mat-row').forEach(r => {
                const productIdInput = r.querySelector('.m-product-id');
                const warehouseIdInput = r.querySelector('.m-warehouse-id');
                mats.push({
                    n: r.querySelector('.mn').value,
                    q: r.querySelector('.mq').value,
                    p: r.querySelector('.mp').value,
                    c: r.querySelector('.mc').value,
                    productId: productIdInput ? productIdInput.value : null,
                    warehouseId: warehouseIdInput ? warehouseIdInput.value : null
                });
            });
            
            if (this.editingOrderId) {
                const o = this.orders.find(x => x.id === this.editingOrderId);
                if (!o) return;
                const previousMats = o.mats ? [...o.mats] : null;
                const dupMsg = document.getElementById('dup-msg');
                const existingActive = this.orders.find(x => x.id !== o.id && x.status === 'active' && x.veh?.plate === plate.toUpperCase());
                if (existingActive) {
                    if (dupMsg) dupMsg.style.display = 'block';
                    if (!confirm(`⚠️ Ya existe otra orden activa con la matrícula ${plate.toUpperCase()}.\n\n¿Continuar?`)) return;
                } else { if (dupMsg) dupMsg.style.display = 'none'; }
                o.veh = { plate: plate.toUpperCase(), brand, km: document.getElementById('f-km').value || 0 };
                o.cli = { name, nif, addr: document.getElementById('f-addr').value, city: document.getElementById('f-city').value, prov: document.getElementById('f-prov').value, cp: document.getElementById('f-cp').value, phone };
                o.urgent = document.getElementById('f-urgent').checked;
                o.work = work;
                o.notes = document.getElementById('f-notes').value;
                o.photos = this.tempPhotos;
                o.sig = this.exportSignature();
                o.safe = document.getElementById('f-safe').checked;
                o.insurance = insuranceData;
                o.mats = mats;
                this.saveToLocalStorage();
                const result = await this.saveOrderToFirebase(o);
                await this.updateStockFromOrder(o, previousMats);
                const editedId = this.editingOrderId;
                this.editingOrderId = null;
                this.formDirty = false;
                document.getElementById('edit-banner').classList.remove('show');
                if (result.success && !result.localOnly) {
                    this.updateDirtyBanner();
                    this.updateSync('synced', '✅ Orden actualizada');
                } else if (result.success && result.localOnly) {
                    this.updateDirtyBanner();
                    this.updateSync('offline', '✅ Actualizada (solo local)');
                } else {
                    this.formDirty = true;
                    this.updateDirtyBanner();
                    this.updateSync('offline', '⚠️ Error al sincronizar');
                }
                this.openDetail(editedId);
                return;
            }
            
            const existingActive = this.orders.find(x => x.status === 'active' && x.veh?.plate === plate.toUpperCase());
            if (existingActive) {
                const dupMsg = document.getElementById('dup-msg');
                if (dupMsg) dupMsg.style.display = 'block';
                if (!confirm(`⚠️ Ya existe una orden activa con la matrícula ${plate.toUpperCase()}.\n\n¿Continuar?`)) return;
            }
            
            const id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
            const invoice = await this.getNextInvoiceNumber();
            if (!invoice) { alert('❌ Error generando número de factura'); return; }
            
            const order = {
                id, invoice, createdAt: new Date().toISOString(), status: 'active', paid: false, urgent: document.getElementById('f-urgent').checked,
                veh: { plate: plate.toUpperCase(), brand, km: document.getElementById('f-km').value || 0 },
                cli: { name, nif, addr: document.getElementById('f-addr').value, city: document.getElementById('f-city').value, prov: document.getElementById('f-prov').value, cp: document.getElementById('f-cp').value, phone },
                work, notes: document.getElementById('f-notes').value, photos: this.tempPhotos, timeLogs: [], rate: 0, discount: 0, mats: mats,
                totals: { labor:0, mat:0, subtotal:0, discount:0, base:0, iva:0, total:0, profit:0 },
                sig: this.exportSignature(), safe: document.getElementById('f-safe').checked,
                insurance: insuranceData
            };
            
            this.orders.push(order);
            this.saveToLocalStorage();
            const result = await this.saveOrderToFirebase(order);
            await this.updateStockFromOrder(order, null);
            
            if (result.success && !result.localOnly) {
                this.formDirty = false;
                this.updateDirtyBanner();
                this.updateSync('synced', '✅ Orden creada');
            } else if (result.success && result.localOnly) {
                this.formDirty = false;
                this.updateDirtyBanner();
                this.updateSync('offline', '✅ Creada (solo local)');
            } else {
                this.formDirty = true;
                this.updateDirtyBanner();
                this.updateSync('offline', '⚠️ Error al sincronizar');
            }
            
            this.currentId = id;
            this.openDetail(id);
        } catch (err) {
            console.error('❌ Error:', err);
            alert('Error: ' + err.message);
        }
    }

    openDetail(id) {
        try {
            this.currentId = id;
            const o = this.orders.find(x => x.id === id);
            if (!o) { 
                alert('❌ Orden no encontrada'); 
                this.currentId = null;
                this.nav('main'); 
                return; 
            }
            if (!o.veh || !o.cli) {
                console.error('❌ Orden con datos corruptos:', o.id);
                alert('❌ Esta orden tiene datos corruptos y no se puede mostrar.');
                this.currentId = null;
                this.nav('main');
                return;
            }

            const el = (sel) => document.getElementById(sel);
            if (el('d-invoice-header')) el('d-invoice-header').textContent = o.invoice || '';
            if (el('d-plate-header')) el('d-plate-header').textContent = o.veh?.plate || '';
            const avatarEl = el('d-avatar');
            if (avatarEl) {
                const initials = (o.cli?.name || '??').split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
                avatarEl.textContent = initials;
            }
            if (el('d-cli')) el('d-cli').textContent = o.cli?.name || 'Sin nombre';
            if (el('d-phone')) el('d-phone').textContent = '📞 ' + (o.cli?.phone || 'Sin teléfono');
            const locationText = `${o.cli?.city || ''}${o.cli?.prov ? ' ('+o.cli.prov+')' : ''}`.trim();
            if (el('d-loc')) el('d-loc').textContent = locationText ? '📍 ' + locationText : '📍 Sin ubicación';
            const kmText = (o.veh?.km && o.veh.km > 0) ? ` · ${o.veh.km}km` : '';
            if (el('d-veh')) el('d-veh').textContent = `${o.veh?.plate || ''} | ${o.veh?.brand || ''}${kmText}`;
            
            const statusBadge = el('d-status-badge');
            if (statusBadge) {
                if (o.status === 'active') {
                    statusBadge.innerHTML = '<span class="status-dot"></span><span class="status-text">Activa</span>';
                    statusBadge.style.background = 'rgba(16, 185, 129, 0.1)';
                    statusBadge.style.borderColor = 'rgba(16, 185, 129, 0.2)';
                    const statusText = statusBadge.querySelector('.status-text');
                    const statusDot = statusBadge.querySelector('.status-dot');
                    if (statusText) statusText.style.color = 'var(--success)';
                    if (statusDot) statusDot.style.background = 'var(--success)';
                } else {
                    statusBadge.innerHTML = '<span class="status-dot"></span><span class="status-text">Finalizada</span>';
                    statusBadge.style.background = 'rgba(100, 116, 139, 0.1)';
                    statusBadge.style.borderColor = 'rgba(100, 116, 139, 0.2)';
                    const statusText = statusBadge.querySelector('.status-text');
                    const statusDot = statusBadge.querySelector('.status-dot');
                    if (statusText) statusText.style.color = 'var(--text-muted)';
                    if (statusDot) statusDot.style.background = 'var(--text-muted)';
                }
            }
            
            const insBadge = el('d-insurance-badge');
            const insCard = el('d-insurance-card');
            if (o.insurance?.active) {
                if (insBadge) {
                    insBadge.style.display = 'flex';
                    const companyEl = el('d-ins-company');
                    if (companyEl) companyEl.textContent = o.insurance.company || '-';
                }
                if (insCard) {
                    insCard.style.display = 'block';
                    if (el('d-ins-detail-company')) el('d-ins-detail-company').textContent = o.insurance.company || '-';
                    if (el('d-ins-detail-policy')) el('d-ins-detail-policy').textContent = o.insurance.policy || '-';
                    if (el('d-ins-detail-claim')) el('d-ins-detail-claim').textContent = o.insurance.claimNumber || 'No indicado';
                    if (el('d-ins-detail-adjuster')) el('d-ins-detail-adjuster').textContent = o.insurance.adjuster || 'No indicado';
                    if (el('d-ins-detail-adjuster-phone')) {
                        const phone = o.insurance.adjusterPhone;
                        el('d-ins-detail-adjuster-phone').textContent = phone ? '📞 ' + phone : 'No indicado';
                    }
                    if (el('d-ins-detail-deductible')) {
                        if (o.insurance.hasDeductible) {
                            el('d-ins-detail-deductible').textContent = (o.insurance.deductibleAmount || 0).toFixed(2) + ' €';
                            el('d-ins-detail-deductible').style.color = 'var(--warning)';
                        } else {
                            el('d-ins-detail-deductible').textContent = 'Sin franquicia';
                            el('d-ins-detail-deductible').style.color = 'var(--success)';
                        }
                    }
                    const notesEl = el('d-ins-detail-notes');
                    const notesTextEl = el('d-ins-detail-notes-text');
                    if (notesEl && notesTextEl) {
                        if (o.insurance.notes) {
                            notesEl.style.display = 'block';
                            notesTextEl.textContent = o.insurance.notes;
                        } else {
                            notesEl.style.display = 'none';
                        }
                    }
                }
            } else {
                if (insBadge) insBadge.style.display = 'none';
                if (insCard) insCard.style.display = 'none';
            }
            
            const btnFinish = el('btn-finish'), btnReopen = el('btn-reopen'), btnEdit = el('btn-edit'), btnDelete = el('btn-delete');
            if (o.status === 'active') {
                if (btnFinish) btnFinish.style.display = 'flex';
                if (btnReopen) btnReopen.style.display = 'none';
                if (btnEdit) { btnEdit.style.display = 'flex'; btnEdit.disabled = false; }
                if (btnDelete) { btnDelete.style.display = 'flex'; btnDelete.disabled = false; }
            } else {
                if (btnFinish) btnFinish.style.display = 'none';
                if (btnReopen) btnReopen.style.display = 'flex';
                if (btnEdit) { btnEdit.style.display = 'flex'; btnEdit.disabled = true; }
                if (btnDelete) btnDelete.style.display = 'none';
            }
            
            if (el('d-urgent')) el('d-urgent').checked = o.urgent || false;
            if (el('d-rate')) el('d-rate').value = o.rate || 0;
            if (el('d-discount')) el('d-discount').value = o.discount || 0;
            if (el('d-notes')) el('d-notes').value = o.notes || '';

            const photosCard = el('card-photos'), photosDiv = el('detail-photos');
            if (o.photos && o.photos.length > 0) {
                if (photosCard) photosCard.style.display = 'block';
                if (photosDiv) photosDiv.innerHTML = o.photos.map(p => `<div class="photo-thumb"><img src="${p}" onclick="app.showPhoto('${p.replace(/'/g, "\\'")}')"></div>`).join('');
            } else {
                if (photosCard) photosCard.style.display = 'none';
            }

            this.renderTimeLogs(o.timeLogs);
            this.updateRunningIndicator(o);
            
            const mList = el('mat-list');
            if (mList) {
                mList.innerHTML = '';
                (o.mats || []).forEach(m => {
                    if (m.productId) {
                        this.addMatRowFromStockWithQty(m);
                    } else {
                        this.addMatRow(m.n, m.q, m.p, m.c);
                    }
                });
                this.refreshMaterialsStockInfo();
            }
            
            if (el('catalog-search')) el('catalog-search').value = '';
            if (el('stock-search-input')) el('stock-search-input').value = '';
            if (el('stock-search-results')) el('stock-search-results').innerHTML = '';
            
            this.calcCosts();
            this.renderCatalogBtns();
            this.nav('detail');
        } catch (err) {
            console.error('❌ Error en openDetail:', err);
            alert('Error al abrir la orden: ' + err.message);
        }
    }

    addMatRowFromStockWithQty(mat) {
        const product = this.stockProducts.find(p => p.id === mat.productId);
        if (!product) {
            this.addMatRow(mat.n, mat.q, mat.p, mat.c);
            return;
        }
        const d = document.createElement('div');
        d.className = 'mat-row with-stock';
        d.dataset.productId = product.id;
        const totalStock = this.getProductTotalStock(product);
        const warehouseId = mat.warehouseId || product.warehouseId;
        const warehouse = this.stockWarehouses.find(w => w.id === warehouseId);
        const locationText = warehouse ? `${warehouse.name}${product.location ? ' · ' + product.location : ''}` : (product.location || '');
        d.innerHTML = `
            <input type="hidden" class="m-product-id" value="${product.id}">
            <input type="hidden" class="m-warehouse-id" value="${warehouseId || ''}">
            <input class="mn" value="${product.name}" placeholder="Concepto" readonly style="background:var(--surface); cursor:not-allowed;">
            <input class="mq" type="number" value="${mat.q || 1}" min="0" oninput="app.calcCosts(); app.refreshMaterialsStockInfo()">
            <input class="mp" type="number" value="${mat.p || product.priceSell || 0}" step="0.01" min="0" oninput="app.calcCosts()">
            <input class="mc" type="number" value="${mat.c || product.priceBuy || 0}" step="0.01" min="0" oninput="app.calcCosts()" style="display:none">
            <button type="button" class="btn-clear" onclick="this.parentElement.remove(); app.calcCosts(); app.refreshMaterialsStockInfo()">×</button>
            <div class="mat-row-stock-info">
                <span>📦 Stock: <strong>${totalStock}</strong></span>
                <span>💰 ${(product.priceSell || 0).toFixed(2)}€</span>
                ${locationText ? `<span>📍 ${locationText}</span>` : ''}
            </div>
        `;
        document.getElementById('mat-list').appendChild(d);
    }

    showPhoto(src) {
        document.getElementById('modal-photo-img').src = src;
        document.getElementById('modal-photo').classList.add('show');
    }

    async startTimeLog() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o || o.runningSince) { if(o?.runningSince) alert('⚠️ Ya hay un temporizador en curso.'); return; }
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
        const start = new Date(o.runningSince), end = new Date();
        const log = { id: Date.now() * 1000 + Math.floor(Math.random() * 1000), start: start.toISOString(), end: end.toISOString(), durationMs: end - start, manual: false, note: '' };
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
        const timeDisplay = document.getElementById('running-since');
        const startedText = document.getElementById('running-started-text');
        const btnStart = document.getElementById('btn-start');
        const btnStop = document.getElementById('btn-stop');
        const badge = document.getElementById('time-status-badge');
        if (!indicator) return;
        if (this.runningTimer) { clearInterval(this.runningTimer); this.runningTimer = null; }
        if (o && o.runningSince) {
            indicator.style.display = 'flex';
            if (btnStart) btnStart.style.display = 'none';
            if (btnStop) btnStop.style.display = 'flex';
            if (badge) {
                badge.textContent = 'En curso';
                badge.style.background = 'rgba(16, 185, 129, 0.15)';
                badge.style.color = '#10b981';
                badge.style.borderColor = 'rgba(16, 185, 129, 0.3)';
            }
            const startDate = new Date(o.runningSince);
            const updateDisplay = () => {
                const now = new Date();
                const diffMs = now - startDate;
                const hours = Math.floor(diffMs / 3600000);
                const mins = Math.floor((diffMs % 3600000) / 60000);
                const secs = Math.floor((diffMs % 60000) / 1000);
                if (timeDisplay) timeDisplay.textContent = `${String(hours).padStart(2,'0')}:${String(mins).padStart(2,'0')}:${String(secs).padStart(2,'0')}`;
                if (startedText) startedText.textContent = `Iniciado: ${startDate.toLocaleDateString('es-ES')} a las ${startDate.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}`;
            };
            updateDisplay();
            this.runningTimer = setInterval(updateDisplay, 1000);
        } else {
            indicator.style.display = 'none';
            if (btnStart) btnStart.style.display = 'flex';
            if (btnStop) btnStop.style.display = 'none';
            if (badge) {
                badge.textContent = 'Listo';
                badge.style.background = 'var(--surface-alt)';
                badge.style.color = 'var(--text-light)';
                badge.style.borderColor = 'var(--border)';
            }
        }
    }

    showManualTimeModal() {
        this._modalOrderId = this.currentId;
        const now = new Date(), toLocalISO = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
        document.getElementById('manual-start').value = toLocalISO(oneHourAgo);
        document.getElementById('manual-end').value = toLocalISO(now);
        document.getElementById('manual-note').value = '';
        this.updateManualPreview();
        document.getElementById('modal-manual-time').classList.add('show');
    }

    updateManualPreview() {
        const startVal = document.getElementById('manual-start').value, endVal = document.getElementById('manual-end').value;
        const preview = document.getElementById('manual-preview'), durationEl = document.getElementById('manual-duration');
        if (!startVal || !endVal) { preview.style.display = 'none'; return; }
        const start = new Date(startVal), end = new Date(endVal);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) { preview.style.display = 'none'; return; }
        if (end <= start) {
            preview.style.display = 'block'; preview.style.background = 'var(--danger-light)'; preview.style.borderColor = 'var(--danger)';
            durationEl.innerText = '⚠️ La hora de fin debe ser posterior';
            return;
        }
        preview.style.display = 'block'; preview.style.background = 'var(--success-light)'; preview.style.borderColor = 'var(--success)';
        const diffMs = end - start;
        durationEl.innerText = `${Math.floor(diffMs / 3600000)}h ${String(Math.round((diffMs % 3600000) / 60000)).padStart(2,'0')}min (${(diffMs/3600000).toFixed(2)} horas)`;
    }

    async saveManualTime() {
        const startVal = document.getElementById('manual-start').value, endVal = document.getElementById('manual-end').value, note = document.getElementById('manual-note').value.trim();
        if (!startVal || !endVal) { alert('⚠️ Indica fecha/hora de inicio y fin'); return; }
        const start = new Date(startVal), end = new Date(endVal);
        if (end <= start) { alert('⚠️ La hora de fin debe ser posterior'); return; }
        const currentId = this._modalOrderId || this.currentId;
        const o = this.orders.find(x => x.id === currentId);
        if (!o) { alert('❌ Orden no válida'); document.getElementById('modal-manual-time').classList.remove('show'); return; }
        const log = { id: Date.now() * 1000 + Math.floor(Math.random() * 1000), start: start.toISOString(), end: end.toISOString(), durationMs: end - start, manual: true, note };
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
        const sortedLogs = [...(logs || [])].sort((a,b) => {
            const diff = new Date(b.start) - new Date(a.start);
            return diff === 0 ? b.id - a.id : diff;
        });
        if (sortedLogs.length === 0) {
            c.innerHTML = `<div class="empty-periods"><div style="font-size: 32px; margin-bottom: 8px; opacity: 0.5;">⏱️</div><div style="color: var(--text-muted); font-size: 13px; font-weight: 500;">Aún no hay periodos registrados</div><div style="color: var(--text-muted); font-size: 12px; margin-top: 4px; opacity: 0.7;">Pulsa "Iniciar" para comenzar a trabajar</div></div>`;
        } else {
            sortedLogs.forEach(log => {
                totalMs += log.durationMs;
                const start = new Date(log.start);
                const end = new Date(log.end);
                const hours = Math.floor(log.durationMs / 3600000);
                const mins = Math.round((log.durationMs % 3600000) / 60000);
                const div = document.createElement('div');
                div.className = 'log-item-premium' + (log.manual ? ' manual' : '');
                const manualBadge = log.manual ? '<span class="log-item-manual-badge">✎ Manual</span>' : '';
                div.innerHTML = `
                    <button class="log-delete-premium" onclick="app.deleteTimeLog(${log.id})" title="Eliminar periodo">×</button>
                    <div class="log-item-header-premium">
                        <span class="log-item-date">${start.toLocaleDateString('es-ES', {weekday:'short', day:'numeric', month:'short'})}</span>
                        ${manualBadge}
                    </div>
                    <div class="log-item-times">
                        <span class="time-icon">🕐</span>
                        <span>${start.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}</span>
                        <span class="time-separator">→</span>
                        <span>${end.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})}</span>
                    </div>
                    <div class="log-item-duration">+${hours}h ${String(mins).padStart(2,'0')}m</div>
                    ${log.note ? `<div class="log-item-note">${log.note}</div>` : ''}
                `;
                c.appendChild(div);
            });
        }
        const totalHours = Math.floor(totalMs / 3600000);
        const totalMins = Math.round((totalMs % 3600000) / 60000);
        document.getElementById('total-hours-display').innerText = `${totalHours}h ${String(totalMins).padStart(2,'0')}m`;
        const o = this.orders.find(x => x.id === this.currentId);
        if (o) o.totalHoursDecimal = totalMs / 3600000;
    }

    async reopenOrder() {
        if (!confirm('¿Reabrir esta orden?\n\nVolverá al estado activo y podrás editarla de nuevo.\n\n⚠️ El stock se restaurará automáticamente.')) return;
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        
        // 🆕 Restaurar stock antes de reabrir
        await this.restoreStockFromOrder(o);
        
        o.status = 'active';
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.updateSync('synced', '🔄 Orden reabierta y stock restaurado');
        this.openDetail(this.currentId);
    }

    async duplicateOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (this.editingOrderId) { this.editingOrderId = null; document.getElementById('edit-banner').classList.remove('show'); }
        if (!confirm(`¿Duplicar orden de ${o.cli?.name || ''} (${o.veh?.plate || ''})?\n\n✅ Se conservarán: Cliente, vehículo, tarifa, seguro\n❌ Se limpiarán: Trabajo, observaciones, tiempos, materiales, fotos, firma\n\nPulsa ACEPTAR.`)) return;
        try {
            const newId = Date.now() * 1000 + Math.floor(Math.random() * 1000);
            const invoice = await this.getNextInvoiceNumber();
            const newOrder = {
                id: newId, invoice, createdAt: new Date().toISOString(), status: 'active', paid: false, urgent: false,
                veh: { ...o.veh }, cli: { ...o.cli }, rate: o.rate || 0, discount: 0,
                work: '', notes: '', photos: [], timeLogs: [], mats: [],
                totals: { labor:0, mat:0, subtotal:0, discount:0, base:0, iva:0, total:0, profit:0 },
                sig: '', safe: false,
                insurance: o.insurance ? {...o.insurance} : null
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
        if (!confirm(`¿ELIMINAR esta orden?\n\n📋 ${o.invoice}\n🚗 ${o.veh.plate}\n👤 ${o.cli.name}\n\n⚠️ El stock se restaurará automáticamente.\n⚠️ NO se puede deshacer.`)) return;
        try {
            this.updateSync('syncing', 'Eliminando...');
            // 🆕 Restaurar stock antes de eliminar
            await this.restoreStockFromOrder(o);
            this.orders = this.orders.filter(x => x.id !== o.id);
            this.saveToLocalStorage();
            if (firebaseReady && db) {
                try { await db.collection('orders').doc(o.id.toString()).delete(); } 
                catch(e) { console.warn('⚠️ No se pudo eliminar en Firebase:', e.message); }
            }
            this.updateSync('synced', '🗑️ Orden eliminada y stock restaurado');
            this.nav('main');
        } catch (e) {
            console.error('Error eliminando:', e);
            alert('Error: ' + e.message);
        }
    }

    async finishOrder() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        let msg = '¿Finalizar orden? Se habilitará la facturación.';
        if (o.runningSince) msg += '\n\n⏱️ Hay un temporizador en curso que se parará automáticamente.';
        if (!confirm(msg)) return;
        let stoppedTimer = false;
        if (o.runningSince) {
            const start = new Date(o.runningSince), end = new Date();
            const log = { id: Date.now() * 1000 + Math.floor(Math.random() * 1000), start: start.toISOString(), end: end.toISOString(), durationMs: end - start, manual: false, note: 'Parado automáticamente al finalizar' };
            if (!o.timeLogs) o.timeLogs = [];
            o.timeLogs.push(log);
            delete o.runningSince;
            stoppedTimer = true;
        }
        o.status = 'completed';
        this.saveToLocalStorage();
        this.saveOrderToFirebase(o);
        this.updateSync('synced', stoppedTimer ? '✅ Orden finalizada (temporizador parado)' : '✅ Orden finalizada');
        this.openDetail(this.currentId);
    }

    checkAndPdf() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        if (o.status !== 'completed') { alert('⚠️ Finaliza la orden primero'); return; }
        if ((o.totals?.labor || 0) <= 0 && (!o.mats || o.mats.length === 0 || (o.totals?.mat || 0) <= 0)) {
            if (!confirm('⚠️ La orden no tiene tiempos ni materiales registrados.\n\n¿Generar factura con total 0€ de todos modos?')) return;
        }
        this.pdf('factura');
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
            matTotal += q * p; matCost += q * c;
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

    async saveDetail() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const previousMats = o.mats ? [...o.mats] : null;
        o.rate = parseFloat(document.getElementById('d-rate').value) || 0;
        o.discount = parseFloat(document.getElementById('d-discount').value) || 0;
        const notesField = document.getElementById('d-notes');
        if (notesField) o.notes = notesField.value;
        o.mats = [];
        document.querySelectorAll('.mat-row').forEach(r => {
            const productIdInput = r.querySelector('.m-product-id');
            const warehouseIdInput = r.querySelector('.m-warehouse-id');
            o.mats.push({
                n: r.querySelector('.mn').value,
                q: r.querySelector('.mq').value,
                p: r.querySelector('.mp').value,
                c: r.querySelector('.mc').value,
                productId: productIdInput ? productIdInput.value : null,
                warehouseId: warehouseIdInput ? warehouseIdInput.value : null
            });
        });
        this.calcCosts();
        this.saveToLocalStorage();
        const result = await this.saveOrderToFirebase(o);
        if (previousMats) {
            await this.updateStockFromOrder(o, previousMats);
        }
        if (result.success && !result.localOnly) {
            this.formDirty = false;
            this.updateDirtyBanner();
            this.updateSync('synced', '✅ Cambios guardados');
        } else if (result.success && result.localOnly) {
            this.formDirty = false;
            this.updateDirtyBanner();
            this.updateSync('offline', '✅ Guardados (solo local)');
        } else {
            this.formDirty = true;
            this.updateDirtyBanner();
            this.updateSync('offline', '⚠️ Error al sincronizar');
        }
    }

    takePhoto() { 
        if (this.tempPhotos.length >= this.MAX_PHOTOS) { alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`); return; }
        document.getElementById('photo-input').click(); 
    }

    async handlePhoto(input) {
        if (!input.files || !input.files[0]) return;
        if (this.tempPhotos.length >= this.MAX_PHOTOS) { alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`); input.value = ''; return; }
        try {
            const compressed = await this.compressImageWithExif(input.files[0], 500, 0.4);
            this.tempPhotos.push(compressed);
            this.renderTempPhotos();
        } catch (e) { console.error('Error foto:', e); alert('Error al procesar imagen: ' + e.message); }
        input.value = '';
    }

    compressImageWithExif(file, maxW, quality) {
        return new Promise((resolve, reject) => {
            if (file.size > 10 * 1024 * 1024) { reject(new Error('Imagen muy grande')); return; }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Error leyendo'));
            reader.onload = (e) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Error cargando'));
                img.onload = () => {
                    this.getExifOrientation(file).then((orientation) => {
                        try {
                            const canvas = document.createElement('canvas');
                            let w = img.width, h = img.height;
                            const needsSwap = orientation >= 5;
                            if (needsSwap) {
                                if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
                                if (h > maxW) { w = Math.round((w * maxW) / h); h = maxW; }
                                canvas.width = h; canvas.height = w;
                            } else {
                                if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
                                if (h > maxW) { w = Math.round((w * maxW) / h); h = maxW; }
                                canvas.width = w; canvas.height = h;
                            }
                            const ctx = canvas.getContext('2d');
                            switch (orientation) {
                                case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
                                case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
                                case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
                                case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
                                case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
                                case 7: ctx.transform(0, -1, -1, 0, h, w); break;
                                case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
                            }
                            ctx.drawImage(img, 0, 0, img.width, img.height);
                            resolve(canvas.toDataURL('image/jpeg', quality));
                        } catch (err) { reject(err); }
                    });
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        });
    }

    getExifOrientation(file) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const view = new DataView(e.target.result);
                if (view.getUint16(0, false) !== 0xFFD8) { resolve(1); return; }
                let offset = 2;
                while (offset < view.byteLength) {
                    if (view.getUint16(offset + 2, false) <= 8) { resolve(1); return; }
                    const marker = view.getUint16(offset, false);
                    offset += 2;
                    let loop = true;
                    while (loop) {
                        if (marker === 0xFFE1) {
                            if (view.getUint32(offset += 2, false) !== 0x45786966) { resolve(1); return; }
                            const little = view.getUint16(offset += 6, false) === 0x4949;
                            offset += view.getUint32(offset + 4, little);
                            const tags = view.getUint16(offset, little);
                            offset += 2;
                            for (let i = 0; i < tags; i++) {
                                if (view.getUint16(offset + (i * 12), little) === 0x0112) {
                                    resolve(view.getUint16(offset + (i * 12) + 8, little));
                                    return;
                                }
                            }
                            loop = false;
                        } else if ((marker & 0xFF00) !== 0xFF00) {
                            resolve(1); loop = false;
                        } else {
                            offset += view.getUint16(offset, false);
                            loop = false;
                        }
                    }
                }
                resolve(1);
            };
            reader.onerror = () => resolve(1);
            reader.readAsArrayBuffer(file.slice(0, 64 * 1024));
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
        if (this.recognitionRunning) {
            try { this.recognition.stop(); } catch(e) {}
            return;
        }
        if (!this.recognition) {
            this.recognition = new SR();
            this.recognition.lang = 'es-ES';
            this.recognition.continuous = false;
            this.recognition.interimResults = false;
        }
        const target = document.getElementById(targetId);
        if (!target) return;
        const btn = document.querySelector(`[onclick="app.voice('${targetId}')"]`);
        this.recognition.onstart = () => { 
            this.recognitionRunning = true;
            if (btn) btn.classList.add('recording'); 
        };
        this.recognition.onresult = (e) => {
            target.value += (target.value ? ' ' : '') + e.results[0][0].transcript;
            if (btn) btn.classList.remove('recording');
            this.recognitionRunning = false;
        };
        this.recognition.onerror = () => { 
            if (btn) btn.classList.remove('recording'); 
            this.recognitionRunning = false;
        };
        this.recognition.onend = () => { 
            if (btn) btn.classList.remove('recording'); 
            this.recognitionRunning = false;
        };
        try { this.recognition.start(); } catch (e) { 
            console.error('Error voz:', e); 
            this.recognitionRunning = false;
        }
    }

    checkHistory(plate) {
        if (this.editingOrderId) return;
        plate = plate.toUpperCase().trim();
        if (!plate) return;
        const hist = this.orders.filter(o => o.status === 'completed' && o.veh?.plate === plate).sort((a,b) => b.id - a.id);
        if (hist.length > 0) {
            const last = hist[0];
            ['name','nif','phone','addr','city','prov','cp'].forEach(k => {
                const el = document.getElementById(`f-${k}`);
                if (el && last.cli?.[k]) el.value = last.cli[k];
            });
            const brandEl = document.getElementById('f-brand');
            if (brandEl && last.veh?.brand) brandEl.value = last.veh.brand;
            document.getElementById('hist-msg').style.display = 'block';
        }
    }

    showHistModal() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const plate = o.veh?.plate;
        if (!plate) { alert('⚠️ Esta orden no tiene matrícula registrada'); return; }
        const hist = this.orders.filter(x => x.veh?.plate === plate && x.id !== o.id).sort((a,b) => b.id - a.id);
        const content = document.getElementById('hist-content');
        if (hist.length === 0) {
            content.innerHTML = `<div class="empty-state-premium empty-state-compact"><div class="empty-icon-wrapper small"><div class="empty-icon">📜</div></div><h3 class="empty-title small">Sin historial</h3><p class="empty-description small">Este vehículo (${plate}) no tiene reparaciones anteriores registradas</p></div>`;
        } else {
            content.innerHTML = hist.map(h => {
                const photosHtml = (h.photos?.length > 0) ? `<div class="hist-item-photos">${h.photos.slice(0,4).map(p => `<img src="${p}" onclick="app.showPhoto('${p.replace(/'/g, "\\'")}')">`).join('')}</div>` : '';
                const totalMs = (h.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0);
                const hours = Math.floor(totalMs / 3600000), mins = Math.round((totalMs % 3600000) / 60000);
                const timesHtml = totalMs > 0 ? `<div class="hist-item-times">⏱️ ${hours}h ${String(mins).padStart(2,'0')}min trabajadas</div>` : '';
                const insuranceHtml = h.insurance?.active ? `<div class="hist-item-times" style="color: var(--insurance-text);">🛡️ Seguro: ${h.insurance.company}</div>` : '';
                return `<div class="hist-item"><div class="hist-item-header"><strong>${new Date(h.createdAt).toLocaleDateString('es-ES')}</strong><span>${(h.totals?.total||0).toFixed(2)}€ ${h.paid?'✅':'💳'}</span></div><div class="hist-item-work">${h.work || 'Sin descripción'}</div>${timesHtml}${insuranceHtml}${h.notes ? `<div class="hist-item-notes">📝 ${h.notes}</div>` : ''}${photosHtml}</div>`;
            }).join('');
        }
        document.getElementById('modal-hist').classList.add('show');
    }

    generatePdfContent(doc, o, type) {
        const s = this.settings, color = [37, 99, 235];
        const EURO = String.fromCharCode(8364);
        const N_ACUTE = String.fromCharCode(209);
        const O_ACUTE = String.fromCharCode(243);
        const I_ACUTE = String.fromCharCode(205);
        doc.setFillColor(...color); doc.rect(0, 0, 210, 40, 'F'); doc.setTextColor(255, 255, 255);
        if (s.logo) { try { doc.addImage(s.logo, s.logo.startsWith('data:image/png') ? 'PNG' : 'JPEG', 10, 5, 30, 30); } catch(e){} }
        doc.setFontSize(20); doc.text(s.name || 'TALLER', 50, 20);
        doc.setFontSize(10); doc.text(`${s.addr || ''} | NIF: ${s.nif || ''}`, 50, 28);
        if (type !== 'zip') doc.text(`${s.phone || ''} | ${s.email || ''}`, 50, 34);
        doc.setTextColor(50, 50, 50); doc.setFontSize(16);
        doc.text((type === 'factura' || type === 'zip') ? `FACTURA ${o.invoice}` : 'RESGUARDO DE ENTRADA', 105, 60, {align:'center'});
        doc.setFontSize(10); doc.setTextColor(100, 100, 100);
        doc.text(`Fecha: ${type === 'zip' ? new Date(o.createdAt).toLocaleDateString('es-ES') : new Date().toLocaleDateString('es-ES')}`, 105, 66, {align:'center'});
        doc.setDrawColor(220, 220, 220); doc.setFillColor(248, 250, 252);
        doc.roundedRect(10, 75, 190, 45, 3, 3, 'FD');
        doc.setTextColor(37, 99, 235); doc.setFontSize(11);
        doc.text('CLIENTE', 15, 85); doc.text('VEH' + I_ACUTE + 'CULO', 110, 85);
        doc.setTextColor(50, 50, 50); doc.setFontSize(10);
        doc.text(`${o.cli?.name || ''} (${o.cli?.nif || ''})`, 15, 92);
        doc.text(`${o.cli?.addr || ''}, ${o.cli?.cp || ''} ${o.cli?.city || ''}`, 15, 98);
        doc.text(`${o.veh?.plate || ''} | ${o.veh?.brand || ''}`, 110, 92);
        doc.text((o.veh?.km && o.veh.km > 0) ? `Km: ${o.veh.km}` : 'Km: -', 110, 98);
        let y = 130;
        const checkPageBreak = (needed) => { if (y + needed > 280) { doc.addPage(); y = 20; return true; } return false; };
        if (o.insurance?.active) {
            checkPageBreak(50);
            doc.setFillColor(239, 246, 255);
            doc.roundedRect(10, y, 190, 40, 3, 3, 'F');
            doc.setDrawColor(59, 130, 246);
            doc.setLineWidth(0.5);
            doc.roundedRect(10, y, 190, 40, 3, 3, 'S');
            doc.setTextColor(30, 64, 175);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text('REPARACI' + N_ACUTE + 'N POR SEGURO', 15, y + 7);
            doc.setFont(undefined, 'normal');
            doc.setTextColor(30, 41, 59);
            doc.setFontSize(9);
            doc.text('Compa' + String.fromCharCode(241) + 'ia: ' + (o.insurance.company || '-'), 15, y + 15);
            doc.text('P' + O_ACUTE + 'liza: ' + (o.insurance.policy || '-'), 15, y + 21);
            const col2 = 110;
            if (o.insurance.claimNumber) doc.text('Siniestro: ' + o.insurance.claimNumber, col2, y + 15);
            if (o.insurance.adjuster) doc.text('Perito: ' + o.insurance.adjuster, col2, y + 21);
            if (o.insurance.adjusterPhone) doc.text('Tel. Perito: ' + o.insurance.adjusterPhone, col2, y + 27);
            if (o.insurance.hasDeductible) {
                doc.setTextColor(234, 88, 12);
                doc.setFont(undefined, 'bold');
                doc.text('Franquicia: ' + (o.insurance.deductibleAmount || 0).toFixed(2) + ' ' + EURO, 15, y + 33);
                doc.setTextColor(30, 41, 59);
                doc.setFont(undefined, 'normal');
                doc.text('(Paga el cliente)', 80, y + 33);
            } else {
                doc.setTextColor(16, 185, 129);
                doc.setFont(undefined, 'bold');
                doc.text('Sin franquicia', 15, y + 33);
                doc.setTextColor(30, 41, 59);
                doc.setFont(undefined, 'normal');
            }
            y += 45;
        }
        if (o.work?.trim()) {
            const workLines = doc.splitTextToSize(o.work, 175);
            const workHeight = Math.min(120, Math.max(18, workLines.length * 5 + 12));
            checkPageBreak(workHeight + 10);
            doc.setFillColor(219, 234, 254); doc.roundedRect(10, y, 190, workHeight, 3, 3, 'F');
            doc.setTextColor(30, 64, 175); doc.setFontSize(10); doc.setFont(undefined, 'bold');
            doc.text('TRABAJO A REALIZAR:', 15, y + 7);
            doc.setFont(undefined, 'normal'); doc.setTextColor(30, 41, 59); doc.setFontSize(9);
            doc.text(workLines, 15, y + 14); y += workHeight + 5;
        }
        if (o.notes?.trim()) {
            const notesLines = doc.splitTextToSize(o.notes, 175);
            const notesHeight = Math.min(50, Math.max(18, notesLines.length * 5 + 12));
            checkPageBreak(notesHeight + 10);
            doc.setFillColor(254, 243, 199); doc.roundedRect(10, y, 190, notesHeight, 3, 3, 'F');
            doc.setTextColor(146, 64, 14); doc.setFontSize(10); doc.setFont(undefined, 'bold');
            doc.text('OBSERVACIONES:', 15, y + 7);
            doc.setFont(undefined, 'normal'); doc.setTextColor(50, 50, 50); doc.setFontSize(9);
            doc.text(notesLines, 15, y + 14); y += notesHeight + 5;
        }
        if (type === 'factura' || type === 'zip') {
            if (o.timeLogs?.length > 0) {
                checkPageBreak(o.timeLogs.length * 6 + 24);
                doc.setFillColor(240, 253, 244); doc.roundedRect(10, y, 190, 10, 3, 3, 'F');
                doc.setTextColor(22, 101, 52); doc.setFontSize(10); doc.setFont(undefined, 'bold');
                doc.text('DESGLOSE DE TIEMPOS', 15, y + 7); y += 14;
                doc.setFont(undefined, 'normal'); doc.setFontSize(9); doc.setTextColor(50, 50, 50);
                let totalHours = 0;
                o.timeLogs.forEach(log => {
                    checkPageBreak(10);
                    const s = new Date(log.start), e = new Date(log.end);
                    const hours = log.durationMs / 3600000; totalHours += hours;
                    const h = Math.floor(hours), m = Math.round((hours - h) * 60);
                    doc.text('• ' + s.toLocaleDateString('es-ES') + ': ' + s.toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}) + ' - ' + e.toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}) + ' (' + h + 'h ' + m + 'min)' + (log.manual?' [Manual]':''), 15, y);
                    y += 6;
                });
                checkPageBreak(10); doc.setFont(undefined, 'bold');
                const rate = o.rate || 0;
                doc.text('TOTAL: ' + Math.floor(totalHours) + 'h ' + Math.round((totalHours%1)*60) + 'min x ' + rate + EURO + '/h = ' + (o.totals?.labor || 0).toFixed(2) + EURO, 15, y); y += 10;
            }
            checkPageBreak(20); doc.setFillColor(...color); doc.rect(10, y, 190, 10, 'F');
            doc.setTextColor(255, 255, 255); doc.setFontSize(10); doc.setFont(undefined, 'bold');
            doc.text('CONCEPTO', 15, y+7); doc.text('TOTAL', 185, y+7, {align:'right'});
            doc.setFont(undefined, 'normal'); y += 15; doc.setTextColor(50, 50, 50);
            if ((o.totals?.labor || 0) > 0) { checkPageBreak(10); doc.text('Mano de Obra', 15, y); doc.text(o.totals.labor.toFixed(2) + ' ' + EURO, 185, y, {align:'right'}); y += 10; }
            (o.mats || []).forEach(m => { checkPageBreak(10); doc.text((m.n || 'Varios') + ' (' + m.q + 'ud)', 15, y); doc.text((m.q*m.p).toFixed(2) + ' ' + EURO, 185, y, {align:'right'}); y += 10; });
            checkPageBreak(50); y += 5; doc.line(130, y, 200, y); y += 8;
            doc.text('Subtotal:', 130, y); doc.text((o.totals?.subtotal||0).toFixed(2) + ' ' + EURO, 185, y, {align:'right'}); y += 7;
            if ((o.totals?.discount || 0) > 0) {
                doc.setTextColor(234, 88, 12); doc.text('Descuento (' + (o.discount || 0) + '%):', 130, y); doc.text('-' + (o.totals.discount || 0).toFixed(2) + ' ' + EURO, 185, y, {align:'right'}); y += 7; doc.setTextColor(50, 50, 50);
            }
            doc.text('Base:', 130, y); doc.text((o.totals?.base||0).toFixed(2) + ' ' + EURO, 185, y, {align:'right'}); y += 7;
            doc.text('IVA (21%):', 130, y); doc.text((o.totals?.iva||0).toFixed(2) + ' ' + EURO, 185, y, {align:'right'}); y += 10;
            doc.setFillColor(...color); doc.rect(130, y-5, 70, 12, 'F');
            doc.setTextColor(255, 255, 255); doc.setFontSize(12); doc.setFont(undefined, 'bold');
            doc.text('TOTAL: ' + (o.totals?.total||0).toFixed(2) + ' ' + EURO, 165, y+3, {align:'right'});
            if (o.insurance?.active) {
                y += 18;
                checkPageBreak(20);
                doc.setTextColor(100, 100, 100);
                doc.setFontSize(8);
                doc.setFont(undefined, 'italic');
                let insuranceNote = 'Reparaci' + O_ACUTE + 'n cubierta por seguro ' + o.insurance.company;
                if (o.insurance.hasDeductible) {
                    insuranceNote += '. Franquicia a cargo del cliente: ' + (o.insurance.deductibleAmount || 0).toFixed(2) + EURO;
                }
                doc.text(insuranceNote, 15, y);
            }
        }
        if (o.sig?.length > 100) { 
            try { checkPageBreak(40); doc.addImage(o.sig, 'PNG', 120, y, 60, 30); doc.setTextColor(100, 100, 100); doc.setFontSize(9); doc.text('Firma del cliente', 135, y + 35); } catch(e){} 
        }
    }

    pdf(type) {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        try {
            const doc = new jsPDF();
            this.generatePdfContent(doc, o, type);
            doc.save(`${type}_${o.veh?.plate || 'orden'}_${o.invoice || ''}.pdf`);
        } catch (err) {
            console.error('Error PDF:', err);
            alert('Error al generar PDF: ' + err.message);
        }
    }

    showWhatsAppTemplates() {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        const vars = { 
            nombre: o.cli?.name || '', 
            matricula: o.veh?.plate || '', 
            total: (o.totals?.total || 0).toFixed(2), 
            trabajo: o.work || '',
            seguro: o.insurance?.active ? o.insurance.company : ''
        };
        const listEl = document.getElementById('wa-templates-list');
        const parts = [];
        (this.settings.templates || []).forEach((tpl) => {
            let text = tpl.text;
            Object.keys(vars).forEach(key => { text = text.replace(new RegExp(`\\{${key}\\}`, 'g'), vars[key]); });
            const safeText = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;').replace(/\n/g, '\\n').replace(/\$/g, '\\$');
            parts.push('<div class="template-item">');
            parts.push('<strong>' + this.escapeHtml(tpl.name) + '</strong>');
            parts.push('<div class="tpl-text">' + this.escapeHtml(text) + '</div>');
            parts.push('<button class="btn-outline" style="width:100%" onclick="app.sendWhatsAppWithText(\'' + safeText + '\')">📤 Usar plantilla</button>');
            parts.push('</div>');
        });
        listEl.innerHTML = parts.length > 0 ? parts.join('') : '<p style="color:var(--text-muted)">No hay plantillas</p>';
        document.getElementById('wa-custom').value = '';
        document.getElementById('modal-wa').classList.add('show');
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    sendWhatsAppWithText(text) {
        const o = this.orders.find(x => x.id === this.currentId);
        if (!o) return;
        let p = (o.cli?.phone || '').replace(/\D/g, '');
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
        const list = this.orders.filter(o => o.createdAt?.startsWith(m) && o.status === 'completed');
        let t=0, b=0, i=0, profit=0, paid=0, pending=0, totalHoursMs=0;
        list.forEach(o => {
            t += o.totals?.total || 0; b += o.totals?.base || 0; i += o.totals?.iva || 0;
            profit += o.totals?.profit || 0;
            if (o.paid) paid += o.totals?.total || 0; else pending += o.totals?.total || 0;
            totalHoursMs += (o.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0);
        });
        document.getElementById('s-tot').innerText = t.toFixed(0)+'€';
        document.getElementById('s-base').innerText = b.toFixed(0)+'€';
        document.getElementById('s-iva').innerText = i.toFixed(0)+'€';
        document.getElementById('s-profit').innerText = profit.toFixed(0)+'€';
        document.getElementById('s-paid').innerText = paid.toFixed(0)+'€';
        document.getElementById('s-pending').innerText = pending.toFixed(0)+'€';
        document.getElementById('s-hours').innerText = (totalHoursMs / 3600000).toFixed(1)+'h';
        document.getElementById('s-count').innerText = list.length;
        document.getElementById('sum-list').innerHTML = list.length > 0 ? list.map(o => `<div class="simple-item ${o.paid?'':'unpaid'}" onclick="app.togglePaid(${o.id})"><span>${o.invoice} ${o.cli?.name || ''} ${o.paid?'✅':'💳'}</span><b>${(o.totals?.total||0).toFixed(2)}€</b></div>`).join('') : '<p style="text-align:center; color:var(--text-muted); padding:20px">Sin facturas este mes</p>';
    }

    async togglePaid(id) {
        const o = this.orders.find(x => x.id === id);
        if (!o) return;
        o.paid = !o.paid;
        this.saveToLocalStorage();
        await this.saveOrderToFirebase(o);
        const syncMsg = o.paid ? '✅ Marcado como pagado' : '💳 Marcado como pendiente';
        this.updateSync('synced', syncMsg);
        this.renderSum();
        if (document.getElementById('screen-main')?.classList.contains('active')) this.renderList();
    }

    csv() {
        const m = document.getElementById('sum-month').value;
        if (!m) return;
        const list = this.orders.filter(o => o.createdAt?.startsWith(m));
        let csv = 'Fecha,Factura,Cliente,NIF,Trabajo,Horas,Base,Descuento,IVA,Total,Margen,Pagado,Seguro,Compañía\n';
        list.forEach(o => {
            const hours = ((o.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0) / 3600000).toFixed(2);
            const hasInsurance = o.insurance?.active ? 'Sí' : 'No';
            const insCompany = o.insurance?.active ? (o.insurance.company || '') : '';
            csv += `${o.createdAt.split('T')[0]},${o.invoice},"${o.cli?.name || ''}","${o.cli?.nif || ''}","${(o.work||'').replace(/"/g, '""').replace(/\n/g, ' ')}",${hours},${(o.totals?.base||0).toFixed(2)},${(o.totals?.discount||0).toFixed(2)},${(o.totals?.iva||0).toFixed(2)},${(o.totals?.total||0).toFixed(2)},${(o.totals?.profit||0).toFixed(2)},${o.paid?'Sí':'No'},${hasInsurance},"${insCompany}"\n`;
        });
        const blob = new Blob(['\uFEFF' + csv], {type:'text/csv;charset=utf-8'});
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `resumen_${m}.csv`; a.click();
    }

    async exportZip() {
        const m = document.getElementById('sum-month').value;
        if (!m) return;
        const list = this.orders.filter(o => o.createdAt?.startsWith(m) && o.status === 'completed');
        if (list.length === 0) { alert('No hay facturas este mes'); return; }
        try {
            const zip = new JSZip();
            for (let i = 0; i < list.length; i++) {
                this.updateSync('syncing', `Generando PDF ${i+1}/${list.length}...`);
                await new Promise(resolve => setTimeout(resolve, 10));
                const doc = new jsPDF();
                this.generatePdfContent(doc, list[i], 'zip');
                zip.file(`${list[i].invoice}_${(list[i].veh?.plate || 'orden').replace(/\s/g,'')}.pdf`, doc.output('blob'));
            }
            this.updateSync('syncing', 'Comprimiendo...');
            const zipBlob = await zip.generateAsync({type:'blob'});
            const a = document.createElement('a'); a.href = URL.createObjectURL(zipBlob); a.download = `facturas_${m}.zip`; a.click();
            this.updateSync('synced', `✅ ${list.length} facturas exportadas`);
        } catch (e) {
            console.error('Error ZIP:', e);
            alert('Error al generar ZIP: ' + e.message);
            this.updateSync('offline', 'Error al exportar');
        }
    }

    renderAnnual() {
        const year = parseInt(document.getElementById('annual-year').value) || new Date().getFullYear();
        const yearStr = String(year);
        const list = this.orders.filter(o => o.createdAt?.startsWith(yearStr) && o.status === 'completed');
        let total=0, profit=0, totalHours=0;
        const clientsMap = {}, materialsMap = {}, monthlyMap = {};
        const monthNames = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
        for (let i = 0; i < 12; i++) monthlyMap[i] = { amount: 0, count: 0 };
        list.forEach(o => {
            total += o.totals?.total || 0; profit += o.totals?.profit || 0;
            const clientName = o.cli?.name || 'Sin nombre';
            clientsMap[clientName] = (clientsMap[clientName] || 0) + (o.totals?.total || 0);
            (o.mats || []).forEach(m => { if (m.n) materialsMap[m.n] = (materialsMap[m.n] || 0) + (parseFloat(m.q) || 0); });
            const month = new Date(o.createdAt).getMonth();
            monthlyMap[month].amount += o.totals?.total || 0;
            monthlyMap[month].count += 1;
            totalHours += (o.timeLogs || []).reduce((sum, l) => sum + (l.durationMs || 0), 0) / 3600000;
        });
        const avg = list.length > 0 ? total / list.length : 0;
        let bestMonth = '-', bestAmount = 0;
        for (let monthIdx = 0; monthIdx < 12; monthIdx++) {
            if (monthlyMap[monthIdx].amount > bestAmount) {
                bestAmount = monthlyMap[monthIdx].amount;
                bestMonth = monthNames[monthIdx];
            }
        }
        document.getElementById('a-tot').innerText = total.toFixed(0)+'€';
        document.getElementById('a-profit').innerText = profit.toFixed(0)+'€';
        document.getElementById('a-count').innerText = list.length;
        document.getElementById('a-avg').innerText = avg.toFixed(0)+'€';
        document.getElementById('a-best-month').innerText = bestMonth;
        document.getElementById('a-hours').innerText = totalHours.toFixed(1)+'h';
        document.getElementById('a-top-clients').innerHTML = Object.entries(clientsMap).sort((a,b) => b[1]-a[1]).slice(0,5).map(([name, amount], i) => `<div class="top-item"><span><span class="rank">#${i+1}</span>${name}</span><strong>${amount.toFixed(0)}€</strong></div>`).join('') || '<p style="color:var(--text-muted)">Sin datos</p>';
        document.getElementById('a-top-materials').innerHTML = Object.entries(materialsMap).sort((a,b) => b[1]-a[1]).slice(0,5).map(([name, qty], i) => `<div class="top-item"><span><span class="rank">#${i+1}</span>${name}</span><strong>${qty.toFixed(0)} uds</strong></div>`).join('') || '<p style="color:var(--text-muted)">Sin datos</p>';
        document.getElementById('a-monthly-chart').innerHTML = monthNames.map((name, i) => {
            const data = monthlyMap[i];
            return `<div class="month-box ${data.amount === bestAmount && data.amount > 0 ? 'best' : ''}"><div class="month-name">${name}</div><div class="month-amount">${data.amount.toFixed(0)}€</div><div class="month-count">${data.count} ord.</div></div>`;
        }).join('');
    }

    loadSettingsUI() {
        const s = this.settings;
        ['name','nif','addr','phone','email'].forEach(k => { const el = document.getElementById(`set-${k}`); if (el) el.value = s[k] || ''; });
        if (s.logo) { const prev = document.getElementById('logo-prev'); if (prev) { prev.src = s.logo; prev.style.display = 'inline-block'; } }
        this.renderSetCat();
        this.renderTemplates();
    }

    upLogo(input) {
        if (input.files && input.files[0]) {
            if (input.files[0].size > 2 * 1024 * 1024) { alert('⚠️ Logo muy grande. Máximo 2MB.'); return; }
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
        ['name','nif','addr','phone','email'].forEach(k => { const el = document.getElementById(`set-${k}`); if (el) this.settings[k] = el.value; });
        this.saveToLocalStorage();
        const result = await this.saveSettingsToFirebase();
        this.updateSync(result.success && !result.localOnly ? 'synced' : 'offline', result.success ? '✅ Configuración guardada' : '✅ Guardada (solo local)');
    }

    renderSetCat() {
        const list = document.getElementById('set-cat-list');
        if (!list) return;
        const catalog = this.settings.catalog || [];
        list.innerHTML = catalog.length > 0 ? catalog.map((c,i) => `<div class="cat-edit-item"><span><strong>${c.n}</strong></span><span style="color:var(--primary)">${c.p}€</span><span style="color:var(--text-light); font-size:11px">C:${c.c||0}€</span><button class="btn-clear" onclick="app.delCat(${i})">×</button></div>`).join('') : '<p style="color:var(--text-muted); text-align:center">Sin conceptos</p>';
    }

    async addCat() {
        const n = document.getElementById('new-cat-n').value.trim();
        const p = parseFloat(document.getElementById('new-cat-p').value);
        const c = parseFloat(document.getElementById('new-cat-c').value) || 0;
        if (!n || isNaN(p) || p < 0) { alert('⚠️ Indica un nombre y un precio válido'); return; }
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
        list.innerHTML = templates.length > 0 ? templates.map((t,i) => `<div class="template-item"><strong>${this.escapeHtml(t.name)}</strong><div class="tpl-text">${this.escapeHtml(t.text)}</div><div class="tpl-actions"><button class="btn-clear" onclick="app.delTemplate(${i})">🗑️ Eliminar</button></div></div>`).join('') : '<p style="color:var(--text-muted); text-align:center">Sin plantillas</p>';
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
        let invoiceCounters = {};
        if (firebaseReady && db) {
            try {
                const countersSnap = await db.collection('counters').get();
                countersSnap.docs.forEach(doc => {
                    const match = doc.id.match(/^invoice_(\d+)$/);
                    if (match) invoiceCounters[match[1]] = doc.data().current || 0;
                });
                if (Object.keys(invoiceCounters).length === 0) {
                    const currentYear = new Date().getFullYear();
                    invoiceCounters[currentYear] = this.orders.filter(o => {
                        if (!o.invoice) return false;
                        const match = o.invoice.match(/FAC-(\d+)-\d+/);
                        return match && parseInt(match[1]) === currentYear;
                    }).length;
                }
            } catch (e) { 
                console.warn('⚠️ No se pudieron obtener contadores:', e.message);
                const currentYear = new Date().getFullYear();
                invoiceCounters[currentYear] = this.orders.filter(o => {
                    if (!o.invoice) return false;
                    const match = o.invoice.match(/FAC-(\d+)-\d+/);
                    return match && parseInt(match[1]) === currentYear;
                }).length;
            }
        }
        const data = JSON.stringify({ orders: this.orders, settings: this.settings, invoiceCounters, date: new Date().toISOString(), version: '4.3' });
        const blob = new Blob([data], {type:'application/json'});
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `backup_${new Date().toISOString().split('T')[0]}.json`; a.click();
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
                if (d.invoiceCounters && firebaseReady && db) {
                    try {
                        for (const [year, count] of Object.entries(d.invoiceCounters)) {
                            await db.collection('counters').doc(`invoice_${year}`).set({ current: count, year: parseInt(year) });
                        }
                    } catch (err) { console.warn('⚠️ No se pudo restaurar contador:', err.message); }
                }
                if (firebaseReady && db) {
                    this.updateSync('syncing', 'Restaurando en la nube...');
                    try {
                        const snap = await db.collection('orders').get();
                        const batch = db.batch();
                        snap.docs.forEach(doc => batch.delete(doc.ref));
                        await batch.commit();
                        for (const order of d.orders) {
                            const data = { ...order }; const id = data.id; delete data.id;
                            await db.collection('orders').doc(id.toString()).set(data);
                        }
                        if (d.settings) await db.collection('settings').doc('main').set(d.settings);
                    } catch (err) { console.warn('⚠️ No se pudo restaurar en Firebase:', err.message); }
                }
                alert('✅ Copia restaurada');
                location.reload();
            } catch (err) { console.error('Error restaurando:', err); alert('Error: ' + err.message); }
        };
        r.readAsText(input.files[0]);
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

    addMat() {
        const searchInput = document.getElementById('stock-search-input');
        if (searchInput) {
            searchInput.focus();
            searchInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
            this.addMatRow('', 1, 0, 0);
        }
    }

    addMatRow(n, q, p, c) {
        const d = document.createElement('div');
        d.className = 'mat-row';
        d.innerHTML = `
            <input class="mn" value="${n}" placeholder="Concepto">
            <input class="mq" type="number" value="${q}" min="0" oninput="app.calcCosts()">
            <input class="mp" type="number" value="${p}" step="0.01" min="0" oninput="app.calcCosts()">
            <input class="mc" type="number" value="${c||0}" step="0.01" min="0" oninput="app.calcCosts()" style="display:none">
            <button type="button" class="btn-clear" onclick="this.parentElement.remove(); app.calcCosts()">×</button>
        `;
        document.getElementById('mat-list').appendChild(d);
    }
}

const app = new App();
app.init();

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' })
            .then(r => console.log('✅ SW:', r.scope))
            .catch(e => console.error('❌ SW:', e));
    });
}