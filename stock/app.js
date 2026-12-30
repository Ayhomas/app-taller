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
    console.log('✅ Firebase Stock inicializado');
} catch (err) {
    console.error('❌ Firebase error:', err.message);
}

class StockApp {
    constructor() {
        this.currentUser = null;
        this.userRole = 'operario';
        this.products = [];
        this.warehouses = [];
        this.suppliers = [];
        this.categories = [];
        this.movements = [];
        this.currentProductId = null;
        this.currentMovementType = 'in';
        this.scanner = null;
        this.scannerContext = null;
        this.tempPhotos = [];
        this.existingPhotos = [];
        this.currentPhotoIndex = 0;
        this.MAX_PHOTOS = 5;
        this.currentView = 'products';
        this.formDirty = false;
        this.searchDebounceTimer = null;
        this.alertDebounceTimer = null;
        
        this.displayedProductsCount = 50;
        this.PAGE_SIZE = 50;
        this.filteredProducts = [];
        
        this.productsListener = null;
        this.warehousesListener = null;
        this.suppliersListener = null;
        this.movementsListener = null;
    }

    async init() {
        if (!firebaseReady) {
            console.error('❌ Firebase no está listo');
            return;
        }
        
        console.log('🚀 Iniciando StockApp Premium...');
        
        auth.onAuthStateChanged((user) => {
            console.log('🔔 Auth state changed:', user ? user.email : 'null');
            
            if (user) {
                this.currentUser = user;
                this.loadUserRole().then(() => {
                    const userAvatar = document.getElementById('user-avatar');
                    const userEmailDisplay = document.getElementById('user-email-display');
                    const userRoleDisplay = document.getElementById('user-role-display');
                    if (userAvatar && userEmailDisplay) {
                        const email = user.email || '';
                        userAvatar.textContent = email.charAt(0).toUpperCase();
                        userEmailDisplay.textContent = email.split('@')[0];
                    }
                    if (userRoleDisplay) userRoleDisplay.textContent = this.userRole;
                    const loginScreen = document.getElementById('screen-login');
                    const mainScreen = document.getElementById('screen-main');
                    if (loginScreen) loginScreen.classList.remove('active');
                    if (mainScreen) mainScreen.classList.add('active');
                    this.loadInitialData();
                });
            } else {
                this.currentUser = null;
                document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
                const loginScreen = document.getElementById('screen-login');
                if (loginScreen) loginScreen.classList.add('active');
            }
        });
        
        this.setupMovementListeners();
        this.setupMarginPreview();
        this.setupSearchDebounce();
    }

    async loadUserRole() {
        if (!this.currentUser) return;
        try {
            const userDoc = await db.collection('users').doc(this.currentUser.uid).get();
            if (userDoc.exists) {
                this.userRole = userDoc.data().role || 'operario';
            }
        } catch (err) {
            console.warn('No se pudo cargar rol:', err);
        }
    }

    async saveUserRole(role) {
        if (!this.currentUser) return;
        try {
            await db.collection('users').doc(this.currentUser.uid).set({
                email: this.currentUser.email,
                role: role,
                updatedAt: new Date().toISOString()
            }, { merge: true });
            this.userRole = role;
        } catch (err) {
            console.error('Error guardando rol:', err);
        }
    }

    // ✅ FIX: Ahora se llama desde un botón, no en init()
    requestNotificationPermission() {
        if ('Notification' in window) {
            if (Notification.permission === 'default') {
                Notification.requestPermission().then(permission => {
                    console.log('Permiso notificaciones:', permission);
                    if (permission === 'granted') {
                        this.updateSync('synced', '🔔 Notificaciones activadas');
                    }
                });
            } else if (Notification.permission === 'granted') {
                this.updateSync('synced', '🔔 Notificaciones ya activas');
            } else {
                alert('⚠️ Las notificaciones están bloqueadas. Actívalas en los ajustes del navegador.');
            }
        } else {
            alert('⚠️ Tu navegador no soporta notificaciones.');
        }
    }

    setupSearchDebounce() {
        const searchInput = document.getElementById('product-search');
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                clearTimeout(this.searchDebounceTimer);
                this.searchDebounceTimer = setTimeout(() => {
                    this.displayedProductsCount = this.PAGE_SIZE;
                    this.filterProducts();
                }, 300);
            });
        }
    }

    setupMovementListeners() {
        const mvWarehouse = document.getElementById('mv-warehouse');
        const mvQuantity = document.getElementById('mv-quantity');
        if (mvWarehouse) mvWarehouse.addEventListener('change', () => this.updateMovementPreview());
        if (mvQuantity) mvQuantity.addEventListener('input', () => this.updateMovementPreview());
    }

    setupMarginPreview() {
        const pfBuy = document.getElementById('pf-price-buy');
        const pfSell = document.getElementById('pf-price-sell');
        const updateMargin = () => {
            const buy = parseFloat(pfBuy?.value);
            const sell = parseFloat(pfSell?.value);
            if (isNaN(buy) || isNaN(sell)) {
                const marginEl = document.getElementById('pf-margin');
                const profitEl = document.getElementById('pf-profit');
                if (marginEl) marginEl.textContent = '0%';
                if (profitEl) profitEl.textContent = '0€';
                return;
            }
            const profit = sell - buy;
            const margin = sell > 0 ? (profit / sell * 100) : 0;
            const marginEl = document.getElementById('pf-margin');
            const profitEl = document.getElementById('pf-profit');
            if (marginEl) marginEl.textContent = margin.toFixed(1) + '%';
            if (profitEl) profitEl.textContent = profit.toFixed(2) + '€';
        };
        if (pfBuy) pfBuy.addEventListener('input', updateMargin);
        if (pfSell) pfSell.addEventListener('input', updateMargin);
    }

    async loadInitialData() {
        try {
            await this.ensureDefaultData();
            this.setupListeners();
            this.updateSync('synced', 'Listo ✓');
        } catch (err) {
            console.error('❌ Error cargando datos:', err);
        }
    }

    async ensureDefaultData() {
        const catsSnap = await db.collection('stock_categories').get();
        if (catsSnap.empty) {
            const defaultCats = [
                { name: 'Recambios', icon: '🔧', color: '#3b82f6' },
                { name: 'Consumibles', icon: '🧴', color: '#8b5cf6' },
                { name: 'Herramientas', icon: '🛠️', color: '#f59e0b' },
                { name: 'Aceites', icon: '🛢️', color: '#10b981' },
                { name: 'Filtros', icon: '🔰', color: '#06b6d4' },
                { name: 'Neumáticos', icon: '🛞', color: '#64748b' },
                { name: 'Electricidad', icon: '⚡', color: '#eab308' },
                { name: 'Otros', icon: '📦', color: '#94a3b8' }
            ];
            for (const cat of defaultCats) {
                await db.collection('stock_categories').add({ ...cat, createdAt: new Date().toISOString() });
            }
        }
        const whSnap = await db.collection('stock_warehouses').get();
        if (whSnap.empty) {
            await db.collection('stock_warehouses').add({
                name: 'Almacén Principal', location: 'Taller', responsible: '', notes: '',
                createdAt: new Date().toISOString(), active: true
            });
        }
    }

    setupListeners() {
        this.productsListener = db.collection('stock_products').onSnapshot((snap) => {
            this.products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            console.log('📦 Productos actualizados:', this.products.length);
            this.refreshCurrentView();
            this.debouncedCheckStockAlerts();
        });
        
        this.warehousesListener = db.collection('stock_warehouses').onSnapshot((snap) => {
            this.warehouses = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(w => w.active !== false);
            this.updateWarehouseSelects();
            this.refreshCurrentView();
        });
        
        this.suppliersListener = db.collection('stock_suppliers').onSnapshot((snap) => {
            this.suppliers = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(s => s.active !== false);
            this.updateSupplierSelects();
            this.refreshCurrentView();
        });
        
        db.collection('stock_categories').onSnapshot((snap) => {
            this.categories = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            this.updateCategorySelects();
            this.renderCategoryFilters();
            this.updateAdvancedSearchCategories();
        });
        
        this.movementsListener = db.collection('stock_movements')
            .orderBy('createdAt', 'desc').limit(500)
            .onSnapshot((snap) => {
                this.movements = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                this.refreshCurrentView();
            });
    }

    // ✅ FIX: Debounce para alertas de stock
    debouncedCheckStockAlerts() {
        clearTimeout(this.alertDebounceTimer);
        this.alertDebounceTimer = setTimeout(() => this.checkStockAlerts(), 5000);
    }

    checkStockAlerts() {
        if (this.userRole !== 'admin') return;
        const lowStockProducts = this.products.filter(p => {
            const total = this.getProductTotalStock(p);
            const minStock = p.stockMin ?? p.minStock ?? 5;
            return total <= minStock && total > 0;
        });
        
        if (lowStockProducts.length > 0 && 'Notification' in window && Notification.permission === 'granted') {
            const lastAlert = localStorage.getItem('lastStockAlert');
            const now = Date.now();
            if (!lastAlert || (now - parseInt(lastAlert)) > 3600000) {
                new Notification('⚠️ Stock Bajo', {
                    body: `${lowStockProducts.length} productos con stock bajo`,
                    icon: './icon-192.png'
                });
                localStorage.setItem('lastStockAlert', now.toString());
            }
        }
    }

    refreshCurrentView() {
        const activeScreen = document.querySelector('.screen.active');
        if (!activeScreen) return;
        const screenId = activeScreen.id;
        if (screenId === 'screen-products') this.renderProducts();
        else if (screenId === 'screen-dashboard') this.renderDashboard();
        else if (screenId === 'screen-product-detail') this.renderProductDetail();
        else if (screenId === 'screen-warehouses') this.renderWarehouses();
        else if (screenId === 'screen-suppliers') this.renderSuppliers();
        else if (screenId === 'screen-reports') this.renderReports();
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

    toggleAuthMode() {
        const loginForm = document.getElementById('login-form');
        const regForm = document.getElementById('register-form');
        if (!loginForm || !regForm) return;
        if (loginForm.style.display === 'none') {
            loginForm.style.display = 'block';
            regForm.style.display = 'none';
        } else {
            loginForm.style.display = 'none';
            regForm.style.display = 'block';
        }
    }

    async login() {
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;
        const errorEl = document.getElementById('login-error');
        if (!email || !password) {
            if (errorEl) { errorEl.innerText = '⚠️ Completa todos los campos'; errorEl.style.display = 'block'; }
            return;
        }
        try {
            this.updateSync('syncing', 'Iniciando sesión...');
            await auth.signInWithEmailAndPassword(email, password);
        } catch (error) {
            let msg = 'Error al iniciar sesión.';
            if (error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') msg = 'Correo o contraseña incorrectos.';
            else if (error.code === 'auth/invalid-email') msg = 'Email no válido.';
            if (errorEl) { errorEl.innerText = '❌ ' + msg; errorEl.style.display = 'block'; }
        }
    }

    async register() {
        const email = document.getElementById('reg-email').value.trim();
        const password = document.getElementById('reg-password').value;
        const role = document.getElementById('reg-role')?.value || 'operario';
        const errorEl = document.getElementById('reg-error');
        if (!email || !password) {
            if (errorEl) { errorEl.innerText = '⚠️ Completa todos los campos'; errorEl.style.display = 'block'; }
            return;
        }
        if (password.length < 6) {
            if (errorEl) { errorEl.innerText = '⚠️ Mínimo 6 caracteres'; errorEl.style.display = 'block'; }
            return;
        }
        try {
            this.updateSync('syncing', 'Creando cuenta...');
            const cred = await auth.createUserWithEmailAndPassword(email, password);
            await this.saveUserRole(role);
        } catch (error) {
            let msg = 'Error al crear cuenta.';
            if (error.code === 'auth/email-already-in-use') msg = 'Email ya registrado.';
            if (errorEl) { errorEl.innerText = '❌ ' + msg; errorEl.style.display = 'block'; }
        }
    }

    async logout() {
        if (!confirm('¿Cerrar sesión?')) return;
        try {
            if (this.productsListener) this.productsListener();
            if (this.warehousesListener) this.warehousesListener();
            if (this.suppliersListener) this.suppliersListener();
            if (this.movementsListener) this.movementsListener();
            this.products = [];
            this.warehouses = [];
            this.suppliers = [];
            this.categories = [];
            this.movements = [];
            this.currentProductId = null;
            await auth.signOut();
        } catch (error) {
            console.error('Error logout:', error);
        }
    }

    // ✅ FIX: Resetear paginación al navegar a products
    nav(screen) {
        if (this.formDirty && screen !== 'product-form') {
            if (!confirm('⚠️ Tienes cambios sin guardar. ¿Salir de todos modos?')) return;
            this.formDirty = false;
        }
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        const target = document.getElementById(`screen-${screen}`);
        if (target) target.classList.add('active');
        window.scrollTo(0, 0);
        this.currentView = screen;
        if (screen === 'dashboard') this.renderDashboard();
        else if (screen === 'products') { 
            this.displayedProductsCount = this.PAGE_SIZE; 
            this.renderProducts(); 
        }
        else if (screen === 'product-detail') {
            if (this.currentProductId) {
                const p = this.products.find(x => x.id === this.currentProductId);
                if (p) this.renderProductDetail();
                else this.nav('products');
            } else this.nav('products');
        }
        else if (screen === 'warehouses') this.renderWarehouses();
        else if (screen === 'suppliers') this.renderSuppliers();
        else if (screen === 'reports') this.renderReports();
    }

    renderDashboard() {
        const totalProducts = this.products.length;
        let totalStockValue = 0;
        let lowStockCount = 0;
        let noStockCount = 0;
        this.products.forEach(p => {
            const totalStock = this.getProductTotalStock(p);
            const minStock = p.stockMin ?? p.minStock ?? 5;
            totalStockValue += totalStock * (p.priceBuy || 0);
            if (totalStock === 0) noStockCount++;
            else if (totalStock <= minStock) lowStockCount++;
        });
        const today = new Date().toDateString();
        const todayMovements = this.movements.filter(m => new Date(this.getTimestamp(m.createdAt)).toDateString() === today).length;
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('dash-total-products', totalProducts);
        set('dash-stock-value', totalStockValue.toFixed(0) + '€');
        set('dash-low-stock', lowStockCount);
        set('dash-no-stock', noStockCount);
        set('dash-warehouses', this.warehouses.length);
        set('dash-today-movements', todayMovements);
        
        const alertsList = document.getElementById('dash-alerts-list');
        if (alertsList) {
            const lowStockProducts = this.products.filter(p => {
                const total = this.getProductTotalStock(p);
                const minStock = p.stockMin ?? p.minStock ?? 5;
                return total <= minStock;
            }).slice(0, 5);
            if (lowStockProducts.length === 0) {
                alertsList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px">✅ Todo el stock está en niveles óptimos</p>';
            } else {
                alertsList.innerHTML = lowStockProducts.map(p => {
                    const total = this.getProductTotalStock(p);
                    const isCritical = total === 0;
                    return `<div class="alert-item ${isCritical ? 'critical' : ''}" onclick="stock.viewProduct('${p.id}')"><span class="alert-icon">${isCritical ? '🚨' : '⚠️'}</span><div class="alert-info"><div class="alert-name">${p.name}</div><div class="alert-detail">${p.code} · Mín: ${p.stockMin ?? p.minStock ?? 5}</div></div><div class="alert-qty">${total}</div></div>`;
                }).join('');
            }
        }
        
        const movementsList = document.getElementById('dash-recent-movements');
        if (movementsList) {
            const recentMovements = this.movements.slice(0, 5);
            if (recentMovements.length === 0) {
                movementsList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px">No hay movimientos registrados</p>';
            } else {
                movementsList.innerHTML = recentMovements.map(m => {
                    const product = this.products.find(p => p.id === m.productId);
                    const warehouse = this.warehouses.find(w => w.id === m.warehouseId);
                    const icon = m.type === 'in' ? '📥' : m.type === 'out' ? '📤' : '⚖️';
                    const sign = m.quantity > 0 ? '+' : '';
                    return `<div class="movement-item ${m.type}"><span class="movement-icon">${icon}</span><div class="movement-info"><div class="movement-reason">${product?.name || 'Producto'}</div><div class="movement-date">${warehouse?.name || ''} · ${new Date(this.getTimestamp(m.createdAt)).toLocaleString('es-ES', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'})}</div></div><div class="movement-qty ${m.type}">${sign}${m.quantity}</div></div>`;
                }).join('');
            }
        }
    }

    // ✅ FIX: Helper para manejar Timestamps de Firebase
    getTimestamp(value) {
        if (!value) return Date.now();
        if (value.toDate) return value.toDate().getTime(); // Firebase Timestamp
        if (value.seconds) return value.seconds * 1000; // Firebase Timestamp alternative
        return new Date(value).getTime();
    }

    // ✅ FIX: Validar priceSell > 0 antes de calcular margen
    renderReports() {
        let totalValue = 0;
        let totalMargin = 0;
        let marginCount = 0;
        let lowStock = 0;
        let noStock = 0;
        let activeProducts = 0;
        
        this.products.forEach(p => {
            if (p.active === false) return;
            activeProducts++;
            const totalStock = this.getProductTotalStock(p);
            const minStock = p.stockMin ?? p.minStock ?? 5;
            totalValue += totalStock * (p.priceBuy || 0);
            if (p.priceBuy > 0 && p.priceSell > 0) {
                totalMargin += ((p.priceSell - p.priceBuy) / p.priceSell * 100);
                marginCount++;
            }
            if (totalStock === 0) noStock++;
            else if (totalStock <= minStock) lowStock++;
        });
        
        const avgMargin = marginCount > 0 ? totalMargin / marginCount : 0;
        const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
        const movements30d = this.movements.filter(m => this.getTimestamp(m.createdAt) > thirtyDaysAgo).length;
        
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('rep-total-value', totalValue.toFixed(0) + '€');
        set('rep-avg-margin', avgMargin.toFixed(1) + '%');
        set('rep-low-stock', lowStock);
        set('rep-no-stock', noStock);
        set('rep-movements-30d', movements30d);
        set('rep-active-products', activeProducts);
        
        const topProducts = [...this.products]
            .filter(p => p.active !== false)
            .map(p => ({ ...p, totalValue: this.getProductTotalStock(p) * (p.priceBuy || 0) }))
            .sort((a, b) => b.totalValue - a.totalValue)
            .slice(0, 10);
        
        const topList = document.getElementById('rep-top-products');
        if (topList) {
            if (topProducts.length === 0) {
                topList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px">Sin datos</p>';
            } else {
                topList.innerHTML = topProducts.map((p, i) => `<div class="report-item" onclick="stock.viewProduct('${p.id}')"><span style="font-weight:800; color:var(--primary); margin-right:10px;">#${i+1}</span><span class="report-item-name">${p.name}</span><span class="report-item-value">${p.totalValue.toFixed(0)}€</span></div>`).join('');
            }
        }
        
        const rotationMap = {};
        this.movements.filter(m => this.getTimestamp(m.createdAt) > thirtyDaysAgo).forEach(m => {
            if (!rotationMap[m.productId]) rotationMap[m.productId] = 0;
            rotationMap[m.productId] += Math.abs(m.quantity);
        });
        const rotationList = Object.entries(rotationMap)
            .map(([productId, qty]) => {
                const p = this.products.find(x => x.id === productId);
                return p ? { ...p, rotation: qty } : null;
            })
            .filter(p => p)
            .sort((a, b) => b.rotation - a.rotation)
            .slice(0, 10);
        
        const rotList = document.getElementById('rep-rotation');
        if (rotList) {
            if (rotationList.length === 0) {
                rotList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px">Sin movimientos en 30 días</p>';
            } else {
                rotList.innerHTML = rotationList.map((p, i) => `<div class="report-item" onclick="stock.viewProduct('${p.id}')"><span style="font-weight:800; color:var(--primary); margin-right:10px;">#${i+1}</span><span class="report-item-name">${p.name}</span><span class="report-item-value">${p.rotation} uds</span></div>`).join('');
            }
        }
        
        const whValue = {};
        this.products.forEach(p => {
            if (p.active === false || !p.stockByWarehouse) return;
            Object.entries(p.stockByWarehouse).forEach(([whId, qty]) => {
                if (!whValue[whId]) whValue[whId] = 0;
                whValue[whId] += qty * (p.priceBuy || 0);
            });
        });
        const whList = Object.entries(whValue)
            .map(([whId, value]) => {
                const wh = this.warehouses.find(w => w.id === whId);
                return { name: wh?.name || 'Almacén', value };
            })
            .sort((a, b) => b.value - a.value);
        
        const whValueList = document.getElementById('rep-warehouse-value');
        if (whValueList) {
            if (whList.length === 0) {
                whValueList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px">Sin datos</p>';
            } else {
                whValueList.innerHTML = whList.map((w, i) => `<div class="report-item"><span style="font-weight:800; color:var(--primary); margin-right:10px;">#${i+1}</span><span class="report-item-name">${w.name}</span><span class="report-item-value">${w.value.toFixed(0)}€</span></div>`).join('');
            }
        }
        
        const typeCount = { in: 0, out: 0, adjust: 0, transfer: 0 };
        this.movements.filter(m => this.getTimestamp(m.createdAt) > thirtyDaysAgo).forEach(m => {
            if (typeCount[m.type] !== undefined) typeCount[m.type]++;
        });
        const typeList = document.getElementById('rep-movements-type');
        if (typeList) {
            typeList.innerHTML = `
                <div class="report-item"><span class="report-item-name">📥 Entradas</span><span class="report-item-value">${typeCount.in}</span></div>
                <div class="report-item"><span class="report-item-name">📤 Salidas</span><span class="report-item-value">${typeCount.out}</span></div>
                <div class="report-item"><span class="report-item-name">⚖️ Ajustes</span><span class="report-item-value">${typeCount.adjust}</span></div>
                <div class="report-item"><span class="report-item-name">🔄 Transferencias</span><span class="report-item-value">${typeCount.transfer}</span></div>
            `;
        }
    }

    getProductTotalStock(product) {
        if (!product || !product.stockByWarehouse) return 0;
        return Object.values(product.stockByWarehouse).reduce((sum, qty) => sum + (qty || 0), 0);
    }

    renderProducts() { this.filterProducts(); }

    filterProducts() {
        const search = (document.getElementById('product-search')?.value || '').toLowerCase();
        const warehouseFilter = document.getElementById('filter-warehouse')?.value || '';
        const stockFilter = document.getElementById('filter-stock')?.value || '';
        const activeCategory = document.querySelector('.filter-chip.active')?.dataset.category || '';
        const sortBy = document.getElementById('sort-by')?.value || 'name-asc';
        
        let filtered = this.products.filter(p => {
            if (p.active === false) return false;
            if (search && !search.startsWith('[Filtro')) {
                const match = (p.name || '').toLowerCase().includes(search) ||
                              (p.code || '').toLowerCase().includes(search) ||
                              (p.reference || '').toLowerCase().includes(search) ||
                              (p.barcode || '').toLowerCase().includes(search);
                if (!match) return false;
            }
            if (activeCategory && p.categoryId !== activeCategory) return false;
            if (warehouseFilter) {
                const qty = p.stockByWarehouse?.[warehouseFilter] || 0;
                if (qty === 0) return false;
            }
            if (stockFilter) {
                const total = this.getProductTotalStock(p);
                const minStock = p.stockMin ?? p.minStock ?? 5;
                if (stockFilter === 'out' && total !== 0) return false;
                if (stockFilter === 'low' && (total === 0 || total > minStock)) return false;
                if (stockFilter === 'ok' && total <= minStock) return false;
            }
            return true;
        });
        
        filtered.sort((a, b) => {
            const stockA = this.getProductTotalStock(a);
            const stockB = this.getProductTotalStock(b);
            const minA = a.stockMin ?? a.minStock ?? 5;
            const minB = b.stockMin ?? b.minStock ?? 5;
            switch (sortBy) {
                case 'name-asc': return (a.name || '').localeCompare(b.name || '');
                case 'name-desc': return (b.name || '').localeCompare(a.name || '');
                case 'stock-asc': return stockA - stockB;
                case 'stock-desc': return stockB - stockA;
                case 'price-asc': return (a.priceSell || 0) - (b.priceSell || 0);
                case 'price-desc': return (b.priceSell || 0) - (a.priceSell || 0);
                default:
                    if (stockA === 0 && stockB !== 0) return -1;
                    if (stockA !== 0 && stockB === 0) return 1;
                    if (stockA <= minA && stockB > minB) return -1;
                    if (stockA > minA && stockB <= minB) return 1;
                    return (a.name || '').localeCompare(b.name || '');
            }
        });
        
        this.filteredProducts = filtered;
        this.renderProductList();
    }

    renderProductList() {
        const list = document.getElementById('products-list');
        const loadMoreBtn = document.getElementById('load-more-btn');
        const countDiv = document.getElementById('products-count');
        if (!list) return;
        
        const toShow = this.filteredProducts.slice(0, this.displayedProductsCount);
        
        if (toShow.length === 0) {
            list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📦</div><div class="empty-state-text">${this.products.length === 0 ? 'No hay productos' : 'Sin resultados'}</div><div class="empty-state-sub">${this.products.length === 0 ? 'Crea tu primer producto' : 'Prueba con otros filtros'}</div></div>`;
            if (loadMoreBtn) loadMoreBtn.style.display = 'none';
            if (countDiv) countDiv.textContent = '';
            return;
        }
        
        list.innerHTML = toShow.map(p => {
            const totalStock = this.getProductTotalStock(p);
            const minStock = p.stockMin ?? p.minStock ?? 5;
            let stockClass = 'ok';
            if (totalStock === 0) stockClass = 'out';
            else if (totalStock <= minStock) stockClass = 'low';
            const category = this.categories.find(c => c.id === p.categoryId);
            const mainPhoto = p.photos?.[0] || null;
            return `<div class="product-card ${stockClass === 'out' ? 'no-stock' : stockClass === 'low' ? 'low-stock' : ''}" onclick="stock.viewProduct('${p.id}')"><div class="product-card-photo">${mainPhoto ? `<img src="${mainPhoto}" alt="${p.name}">` : `<span class="photo-fallback">${category?.icon || '📦'}</span>`}</div><div class="product-info"><div class="product-name">${p.name}</div><div class="product-meta"><span class="product-code-tag">${p.code}</span>${p.brand ? `<span>${p.brand}</span>` : ''}</div></div><div class="product-stock-info"><div class="product-stock-value ${stockClass}">${totalStock}</div><div class="product-stock-label">uds</div></div></div>`;
        }).join('');
        
        if (loadMoreBtn) {
            loadMoreBtn.style.display = this.displayedProductsCount < this.filteredProducts.length ? 'block' : 'none';
        }
        if (countDiv) {
            countDiv.textContent = `Mostrando ${toShow.length} de ${this.filteredProducts.length} productos`;
        }
    }

    loadMoreProducts() {
        this.displayedProductsCount += this.PAGE_SIZE;
        this.renderProductList();
    }

    renderCategoryFilters() {
        const container = document.getElementById('category-filters');
        if (!container) return;
        container.innerHTML = `<div class="filter-chip active" data-category="" onclick="stock.setCategoryFilter(this, '')">Todas</div>` +
            this.categories.map(c => `<div class="filter-chip" data-category="${c.id}" onclick="stock.setCategoryFilter(this, '${c.id}')">${c.icon} ${c.name}</div>`).join('');
    }

    setCategoryFilter(el, categoryId) {
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
        el.classList.add('active');
        this.displayedProductsCount = this.PAGE_SIZE;
        this.filterProducts();
    }

    updateWarehouseSelects() {
        ['filter-warehouse', 'pf-warehouse', 'mv-warehouse', 'adv-warehouse'].forEach(id => {
            const select = document.getElementById(id);
            if (!select) return;
            const currentValue = select.value;
            const isFirstOption = id === 'filter-warehouse' || id === 'adv-warehouse';
            select.innerHTML = isFirstOption ? '<option value="">Todos los almacenes</option>' : '';
            this.warehouses.forEach(w => { select.innerHTML += `<option value="${w.id}">${w.name}</option>`; });
            if (currentValue) select.value = currentValue;
        });
    }

    updateSupplierSelects() {
        const select = document.getElementById('pf-supplier');
        if (!select) return;
        const currentValue = select.value;
        select.innerHTML = '<option value="">Sin proveedor asignado</option>';
        this.suppliers.forEach(s => { select.innerHTML += `<option value="${s.id}">${s.name}</option>`; });
        if (currentValue) select.value = currentValue;
    }

    updateCategorySelects() {
        const select = document.getElementById('pf-category');
        if (!select) return;
        const currentValue = select.value;
        select.innerHTML = '<option value="">Seleccionar...</option>';
        this.categories.forEach(c => { select.innerHTML += `<option value="${c.id}">${c.icon} ${c.name}</option>`; });
        if (currentValue) select.value = currentValue;
    }

    updateAdvancedSearchCategories() {
        const select = document.getElementById('adv-category');
        if (!select) return;
        const currentValue = select.value;
        select.innerHTML = '<option value="">Todas</option>';
        this.categories.forEach(c => { select.innerHTML += `<option value="${c.id}">${c.icon} ${c.name}</option>`; });
        if (currentValue) select.value = currentValue;
    }

    newProduct() {
        this.currentProductId = null;
        this.tempPhotos = [];
        this.existingPhotos = [];
        this.formDirty = false;
        const title = document.getElementById('product-form-title');
        const submit = document.getElementById('product-form-submit');
        if (title) title.textContent = 'Nuevo Producto';
        if (submit) submit.textContent = '💾 Guardar Producto';
        const form = document.getElementById('product-form');
        if (form) form.reset();
        const stockMin = document.getElementById('pf-stock-min');
        const stockMax = document.getElementById('pf-stock-max');
        if (stockMin) stockMin.value = 5;
        if (stockMax) stockMax.value = 100;
        this.renderProductPhotosPreview();
        this.nav('product-form');
    }

    editProduct() {
        if (!this.currentProductId) return;
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) { alert('❌ Producto no encontrado'); this.nav('products'); return; }
        this.tempPhotos = [];
        this.existingPhotos = [...(p.photos || [])];
        this.formDirty = false;
        const title = document.getElementById('product-form-title');
        const submit = document.getElementById('product-form-submit');
        if (title) title.textContent = 'Editar Producto';
        if (submit) submit.textContent = '💾 Actualizar';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('pf-name', p.name || '');
        set('pf-code', p.code || '');
        set('pf-barcode', p.barcode || '');
        set('pf-category', p.categoryId || '');
        set('pf-brand', p.brand || '');
        set('pf-reference', p.reference || '');
        set('pf-price-buy', p.priceBuy || 0);
        set('pf-price-sell', p.priceSell || 0);
        set('pf-stock-min', p.stockMin ?? p.minStock ?? 5);
        set('pf-stock-max', p.stockMax ?? 100);
        set('pf-location', p.location || '');
        set('pf-notes', p.notes || '');
        if (p.stockByWarehouse) {
            const firstWarehouse = Object.keys(p.stockByWarehouse)[0];
            if (firstWarehouse) set('pf-warehouse', firstWarehouse);
        }
        if (p.supplierId) set('pf-supplier', p.supplierId);
        this.renderProductPhotosPreview();
        this.nav('product-form');
    }

    cancelProductForm() {
        if (this.formDirty) {
            if (!confirm('⚠️ Tienes cambios sin guardar. ¿Cancelar de todos modos?')) return;
        }
        this.formDirty = false;
        this.nav('products');
    }

    takeProductPhoto() {
        if (this.existingPhotos.length + this.tempPhotos.length >= this.MAX_PHOTOS) {
            alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`);
            return;
        }
        document.getElementById('product-photo-input').click();
    }

    async handleProductPhoto(input) {
        if (!input.files || !input.files[0]) return;
        if (this.existingPhotos.length + this.tempPhotos.length >= this.MAX_PHOTOS) {
            alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`);
            input.value = '';
            return;
        }
        try {
            this.updateSync('syncing', 'Procesando foto...');
            const compressed = await this.compressImage(input.files[0], 600, 0.6);
            this.tempPhotos.push(compressed);
            this.renderProductPhotosPreview();
            this.formDirty = true;
        } catch (e) {
            console.error('Error foto:', e);
            alert('Error al procesar imagen: ' + e.message);
        }
        input.value = '';
    }

    async compressImage(file, maxW, quality) {
        return new Promise((resolve, reject) => {
            if (file.size > 10 * 1024 * 1024) { reject(new Error('Imagen muy grande (máx 10MB)')); return; }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Error leyendo archivo'));
            reader.onload = (e) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Error cargando imagen'));
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let w = img.width, h = img.height;
                    if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
                    if (h > maxW) { w = Math.round((w * maxW) / h); h = maxW; }
                    canvas.width = w; canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, w, h);
                    ctx.drawImage(img, 0, 0, w, h);
                    resolve(canvas.toDataURL('image/jpeg', quality));
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        });
    }

    renderProductPhotosPreview() {
        const container = document.getElementById('product-photos-preview');
        if (!container) return;
        const allPhotos = [...this.existingPhotos, ...this.tempPhotos];
        if (allPhotos.length === 0) { container.innerHTML = ''; return; }
        container.innerHTML = allPhotos.map((photo, idx) => {
            const isExisting = idx < this.existingPhotos.length;
            const isMain = idx === 0;
            const removeFn = isExisting ? `stock.removeExistingPhoto(${idx})` : `stock.removeTempPhoto(${idx - this.existingPhotos.length})`;
            return `<div class="product-photo-thumb"><img src="${photo}" onclick="stock.viewPhotoFullscreen(${idx})" alt="Foto ${idx + 1}">${isMain ? '<span class="main-badge">Principal</span>' : ''}<button type="button" class="remove-photo" onclick="${removeFn}" title="Eliminar">×</button></div>`;
        }).join('');
    }

    removeTempPhoto(idx) {
        if (!confirm('¿Eliminar esta foto?')) return;
        this.tempPhotos.splice(idx, 1);
        this.renderProductPhotosPreview();
        this.formDirty = true;
    }

    removeExistingPhoto(idx) {
        if (!confirm('¿Eliminar esta foto? Se borrará también del servidor al guardar.')) return;
        this.existingPhotos.splice(idx, 1);
        this.renderProductPhotosPreview();
        this.formDirty = true;
    }

    async uploadPhotos(productId) {
        const uploadedUrls = [];
        for (let i = 0; i < this.tempPhotos.length; i++) {
            const dataUrl = this.tempPhotos[i];
            const photoId = `${Date.now()}_${i}`;
            const path = `stock_products/${productId}/${photoId}.jpg`;
            try {
                const response = await fetch(dataUrl);
                const blob = await response.blob();
                const ref = storage.ref(path);
                await ref.put(blob, { contentType: 'image/jpeg' });
                const url = await ref.getDownloadURL();
                uploadedUrls.push(url);
                this.updateSync('syncing', `Subiendo foto ${i + 1}/${this.tempPhotos.length}...`);
            } catch (err) {
                console.error('Error subiendo foto:', err);
                throw new Error('Error al subir foto: ' + err.message);
            }
        }
        return [...this.existingPhotos, ...uploadedUrls];
    }

    async deleteOldPhotos(productId, photosToDelete) {
        for (const url of photosToDelete) {
            try {
                const urlObj = new URL(url);
                const pathPart = urlObj.pathname;
                const match = pathPart.match(/\/o\/(.+?)(\?|$)/);
                if (match) {
                    const path = decodeURIComponent(match[1]);
                    const ref = storage.ref(path);
                    await ref.delete();
                }
            } catch (err) {
                console.warn('No se pudo eliminar foto:', err);
            }
        }
    }

    // ✅ FIX: Validación robusta de precios + historial
    async saveProduct(e) {
        if (e) e.preventDefault();
        const get = (id) => document.getElementById(id)?.value?.trim() || '';
        const priceBuy = parseFloat(document.getElementById('pf-price-buy')?.value);
        const priceSell = parseFloat(document.getElementById('pf-price-sell')?.value);
        if (isNaN(priceBuy) || priceBuy < 0) { alert('⚠️ Precio de compra no válido'); return; }
        if (isNaN(priceSell) || priceSell < 0) { alert('⚠️ Precio de venta no válido'); return; }
        const data = {
            name: get('pf-name'),
            code: get('pf-code').toUpperCase(),
            barcode: get('pf-barcode'),
            categoryId: get('pf-category'),
            brand: get('pf-brand'),
            reference: get('pf-reference'),
            priceBuy: priceBuy,
            priceSell: priceSell,
            stockMin: parseInt(document.getElementById('pf-stock-min')?.value) || 5,
            stockMax: parseInt(document.getElementById('pf-stock-max')?.value) || 100,
            location: get('pf-location'),
            warehouseId: get('pf-warehouse'),
            supplierId: get('pf-supplier'),
            notes: get('pf-notes'),
            updatedAt: new Date().toISOString()
        };
        if (!data.name) { alert('⚠️ El nombre es obligatorio'); return; }
        if (!data.code) { alert('⚠️ El código es obligatorio'); return; }
        if (!data.categoryId) { alert('⚠️ Selecciona una categoría'); return; }
        if (!data.warehouseId) { alert('⚠️ Selecciona un almacén'); return; }
        try {
            if (this.currentProductId) {
                const existing = this.products.find(p => p.id === this.currentProductId);
                const stockByWarehouse = existing?.stockByWarehouse || {};
                const oldPhotos = existing?.photos || [];
                const oldPriceBuy = existing?.priceBuy || 0;
                const oldPriceSell = existing?.priceSell || 0;
                if (existing && existing.warehouseId !== data.warehouseId && data.warehouseId) {
                    const oldWh = existing.warehouseId;
                    const newWh = data.warehouseId;
                    const oldQty = stockByWarehouse[oldWh] || 0;
                    if (oldQty > 0) {
                        stockByWarehouse[newWh] = (stockByWarehouse[newWh] || 0) + oldQty;
                        delete stockByWarehouse[oldWh];
                    }
                }
                let finalPhotos = [...this.existingPhotos];
                if (this.tempPhotos.length > 0) {
                    this.updateSync('syncing', 'Subiendo fotos...');
                    finalPhotos = await this.uploadPhotos(this.currentProductId);
                }
                const photosToDelete = oldPhotos.filter(url => !finalPhotos.includes(url));
                if (photosToDelete.length > 0) await this.deleteOldPhotos(this.currentProductId, photosToDelete);
                const priceHistory = existing?.priceHistory || [];
                if (oldPriceBuy !== data.priceBuy || oldPriceSell !== data.priceSell) {
                    priceHistory.push({
                        date: new Date().toISOString(),
                        priceBuy: data.priceBuy,
                        priceSell: data.priceSell,
                        userId: this.currentUser?.uid
                    });
                }
                await db.collection('stock_products').doc(this.currentProductId).update({
                    ...data, stockByWarehouse: stockByWarehouse, photos: finalPhotos, priceHistory: priceHistory.slice(-20)
                });
                this.formDirty = false;
                this.updateSync('synced', '✅ Producto actualizado');
                this.viewProduct(this.currentProductId);
            } else {
                const stockByWarehouse = {};
                if (data.warehouseId) stockByWarehouse[data.warehouseId] = 0;
                const docRef = await db.collection('stock_products').add({
                    ...data, stockByWarehouse: stockByWarehouse, photos: [],
                    createdAt: new Date().toISOString(), active: true,
                    priceHistory: [{ date: new Date().toISOString(), priceBuy: data.priceBuy, priceSell: data.priceSell, userId: this.currentUser?.uid }]
                });
                if (this.tempPhotos.length > 0) {
                    this.updateSync('syncing', 'Subiendo fotos...');
                    const uploadedUrls = await this.uploadPhotos(docRef.id);
                    await db.collection('stock_products').doc(docRef.id).update({ photos: uploadedUrls });
                }
                this.formDirty = false;
                this.updateSync('synced', '✅ Producto creado');
                this.viewProduct(docRef.id);
            }
        } catch (err) {
            console.error('Error guardando producto:', err);
            alert('Error: ' + err.message);
        }
    }

    viewProduct(productId) {
        this.currentProductId = productId;
        this.currentPhotoIndex = 0;
        this.renderProductDetail();
        this.nav('product-detail');
    }

    renderProductDetail() {
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) { alert('❌ Producto no encontrado'); this.nav('products'); return; }
        const category = this.categories.find(c => c.id === p.categoryId);
        const supplier = this.suppliers.find(s => s.id === p.supplierId);
        const totalStock = this.getProductTotalStock(p);
        const totalValue = totalStock * (p.priceBuy || 0);
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('product-detail-title', p.name);
        set('prod-name', p.name);
        set('prod-code', p.code + (p.barcode ? ` · ${p.barcode}` : ''));
        set('prod-category', category?.name || 'Sin categoría');
        set('prod-total-stock', totalStock);
        set('prod-total-value', totalValue.toFixed(2) + '€');
        set('prod-sell-price', (p.priceSell || 0).toFixed(2) + '€');
        set('prod-brand', p.brand || '-');
        set('prod-reference', p.reference || '-');
        set('prod-location', p.location || '-');
        set('prod-supplier', supplier?.name || '-');
        set('prod-min-stock', p.stockMin ?? p.minStock ?? 0);
        set('prod-buy-price', (p.priceBuy || 0).toFixed(2) + '€');
        const avatarEl = document.getElementById('prod-avatar');
        if (avatarEl) {
            avatarEl.textContent = category?.icon || '📦';
            avatarEl.style.display = (p.photos?.length > 0) ? 'none' : 'flex';
        }
        this.renderProductGallery(p);
        this.renderPriceHistory(p);
        const warehouseStockList = document.getElementById('prod-warehouse-stock');
        if (warehouseStockList) {
            const stockByWarehouse = p.stockByWarehouse || {};
            if (Object.keys(stockByWarehouse).length === 0) {
                warehouseStockList.innerHTML = '<p style="color:var(--text-muted); text-align:center; padding:15px">Sin almacenes asignados</p>';
            } else {
                warehouseStockList.innerHTML = Object.entries(stockByWarehouse).map(([whId, qty]) => {
                    const wh = this.warehouses.find(w => w.id === whId);
                    return `<div class="warehouse-stock-item"><span class="warehouse-stock-name">🏢 ${wh?.name || 'Almacén'}</span><span class="warehouse-stock-qty">${qty}</span></div>`;
                }).join('');
            }
        }
        const productMovements = this.movements.filter(m => m.productId === p.id).slice(0, 20);
        const movementsList = document.getElementById('prod-movements-list');
        if (movementsList) {
            if (productMovements.length === 0) {
                movementsList.innerHTML = '<p style="color:var(--text-muted); text-align:center; padding:15px">No hay movimientos registrados</p>';
            } else {
                movementsList.innerHTML = productMovements.map(m => {
                    const wh = this.warehouses.find(w => w.id === m.warehouseId);
                    const icon = m.type === 'in' ? '📥' : m.type === 'out' ? '📤' : '⚖️';
                    const sign = m.quantity > 0 ? '+' : '';
                    const reasonText = { purchase: 'Compra', sale: 'Venta', return: 'Devolución', adjustment: 'Ajuste', damage: 'Merma', transfer: 'Transferencia', other: 'Otro' }[m.reason] || m.reason;
                    return `<div class="movement-item ${m.type}"><span class="movement-icon">${icon}</span><div class="movement-info"><div class="movement-reason">${reasonText}</div><div class="movement-date">${wh?.name || ''} · ${new Date(this.getTimestamp(m.createdAt)).toLocaleString('es-ES', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'})}${m.notes ? ' · ' + m.notes : ''}</div></div><div class="movement-qty ${m.type}">${sign}${m.quantity}</div></div>`;
                }).join('');
            }
        }
    }

    renderPriceHistory(p) {
        const container = document.getElementById('prod-price-history');
        if (!container) return;
        const history = p.priceHistory || [];
        if (history.length === 0) {
            container.innerHTML = '<p style="color:var(--text-muted); text-align:center; padding:15px">Sin historial de precios</p>';
            return;
        }
        container.innerHTML = history.slice().reverse().map(h => `
            <div class="price-history-item">
                <span class="price-history-date">${new Date(this.getTimestamp(h.date)).toLocaleDateString('es-ES')}</span>
                <span class="price-history-buy">Compra: ${h.priceBuy.toFixed(2)}€</span>
                <span class="price-history-sell">Venta: ${h.priceSell.toFixed(2)}€</span>
            </div>
        `).join('');
    }

    renderProductGallery(p) {
        const mainEl = document.getElementById('prod-gallery-main');
        const thumbsEl = document.getElementById('prod-gallery-thumbs');
        if (!mainEl || !thumbsEl) return;
        const photos = p.photos || [];
        if (photos.length === 0) {
            mainEl.innerHTML = '<div class="product-gallery-placeholder">📷</div>';
            thumbsEl.innerHTML = '';
            return;
        }
        const mainPhoto = photos[this.currentPhotoIndex] || photos[0];
        mainEl.innerHTML = `<img src="${mainPhoto}" alt="${p.name}">`;
        thumbsEl.innerHTML = photos.map((photo, idx) => `<div class="product-gallery-thumb ${idx === this.currentPhotoIndex ? 'active' : ''}" onclick="stock.setMainPhoto(${idx})"><img src="${photo}" alt="Foto ${idx + 1}"></div>`).join('');
    }

    setMainPhoto(idx) { this.currentPhotoIndex = idx; const p = this.products.find(x => x.id === this.currentProductId); if (p) this.renderProductGallery(p); }

    viewFullPhoto() {
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p || !p.photos || p.photos.length === 0) return;
        const modal = document.getElementById('modal-photo-view');
        const img = document.getElementById('photo-view-img');
        const counter = document.getElementById('photo-view-counter');
        if (modal && img && counter) {
            img.src = p.photos[this.currentPhotoIndex];
            counter.textContent = `${this.currentPhotoIndex + 1} / ${p.photos.length}`;
            modal.classList.add('show');
        }
    }

    closePhotoView() { const modal = document.getElementById('modal-photo-view'); if (modal) modal.classList.remove('show'); }

    prevPhoto(event) {
        if (event) event.stopPropagation();
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p || !p.photos) return;
        this.currentPhotoIndex = (this.currentPhotoIndex - 1 + p.photos.length) % p.photos.length;
        const img = document.getElementById('photo-view-img');
        const counter = document.getElementById('photo-view-counter');
        if (img) img.src = p.photos[this.currentPhotoIndex];
        if (counter) counter.textContent = `${this.currentPhotoIndex + 1} / ${p.photos.length}`;
        this.renderProductGallery(p);
    }

    nextPhoto(event) {
        if (event) event.stopPropagation();
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p || !p.photos) return;
        this.currentPhotoIndex = (this.currentPhotoIndex + 1) % p.photos.length;
        const img = document.getElementById('photo-view-img');
        const counter = document.getElementById('photo-view-counter');
        if (img) img.src = p.photos[this.currentPhotoIndex];
        if (counter) counter.textContent = `${this.currentPhotoIndex + 1} / ${p.photos.length}`;
        this.renderProductGallery(p);
    }

    viewPhotoFullscreen(idx) {
        this.currentPhotoIndex = idx;
        const allPhotos = [...this.existingPhotos, ...this.tempPhotos];
        const modal = document.getElementById('modal-photo-view');
        const img = document.getElementById('photo-view-img');
        const counter = document.getElementById('photo-view-counter');
        if (modal && img && counter) {
            img.src = allPhotos[idx];
            counter.textContent = `${idx + 1} / ${allPhotos.length}`;
            modal.classList.add('show');
        }
    }

    // ✅ FIX: Fallback si QRCode no carga
    showQRCode() {
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) return;
        const container = document.getElementById('qr-code-container');
        const info = document.getElementById('qr-product-info');
        if (!container || !info) return;
        container.innerHTML = '';
        const qrData = JSON.stringify({ id: p.id, code: p.code, name: p.name, barcode: p.barcode });
        if (typeof QRCode !== 'undefined') {
            new QRCode(container, {
                text: qrData,
                width: 200,
                height: 200,
                colorDark: '#000000',
                colorLight: '#ffffff',
                correctLevel: QRCode.CorrectLevel.M
            });
        } else {
            container.innerHTML = '<p style="color:var(--text-muted); padding:20px;">⚠️ Librería QR no cargada. Verifica tu conexión.</p>';
        }
        info.textContent = `${p.name} - ${p.code}`;
        document.getElementById('modal-qr').classList.add('show');
    }

    downloadQR() {
        const container = document.getElementById('qr-code-container');
        const canvas = container.querySelector('canvas');
        if (canvas) {
            const link = document.createElement('a');
            link.download = `qr-${this.currentProductId}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        } else {
            alert('⚠️ No hay código QR generado para descargar');
        }
    }

    newMovement(type) {
        if (!this.currentProductId) return;
        this.currentMovementType = type;
        const titles = { in: '📥 Entrada de Stock', out: '📤 Salida de Stock', adjust: '⚖️ Ajuste de Inventario' };
        const titleEl = document.getElementById('movement-modal-title');
        if (titleEl) titleEl.textContent = titles[type];
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('mv-quantity', 1);
        set('mv-reason', type === 'in' ? 'purchase' : type === 'out' ? 'sale' : 'adjustment');
        set('mv-notes', '');
        document.querySelectorAll('.movement-type-btn').forEach(b => b.classList.remove('active'));
        const activeBtn = document.querySelector(`.movement-type-btn[data-type="${type}"]`);
        if (activeBtn) activeBtn.classList.add('active');
        this.updateMovementPreview();
        const modal = document.getElementById('modal-movement');
        if (modal) modal.classList.add('show');
    }

    setMovementType(type) {
        this.currentMovementType = type;
        document.querySelectorAll('.movement-type-btn').forEach(b => b.classList.remove('active'));
        const btn = document.querySelector(`.movement-type-btn[data-type="${type}"]`);
        if (btn) btn.classList.add('active');
        const reasonEl = document.getElementById('mv-reason');
        if (reasonEl) {
            if (type === 'in') reasonEl.value = 'purchase';
            else if (type === 'out') reasonEl.value = 'sale';
            else reasonEl.value = 'adjustment';
        }
        this.updateMovementPreview();
    }

    updateMovementPreview() {
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) return;
        const warehouseId = document.getElementById('mv-warehouse')?.value;
        const quantity = parseInt(document.getElementById('mv-quantity')?.value) || 0;
        const currentStock = p.stockByWarehouse?.[warehouseId] || 0;
        let newStock = currentStock;
        if (this.currentMovementType === 'in') newStock += quantity;
        else if (this.currentMovementType === 'out') newStock -= quantity;
        else if (this.currentMovementType === 'adjust') newStock = quantity;
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('mv-current-stock', currentStock);
        set('mv-new-stock', newStock);
    }

    async saveMovement() {
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) return;
        const warehouseId = document.getElementById('mv-warehouse')?.value;
        const quantity = parseInt(document.getElementById('mv-quantity')?.value) || 0;
        const reason = document.getElementById('mv-reason')?.value;
        const notes = document.getElementById('mv-notes')?.value.trim() || '';
        if (!warehouseId) { alert('⚠️ Selecciona un almacén'); return; }
        if (quantity <= 0) { alert('⚠️ La cantidad debe ser mayor que 0'); return; }
        const currentStock = p.stockByWarehouse?.[warehouseId] || 0;
        let newStock = currentStock;
        let movementQty = quantity;
        if (this.currentMovementType === 'in') { newStock += quantity; }
        else if (this.currentMovementType === 'out') {
            if (quantity > currentStock) { if (!confirm(`⚠️ Stock insuficiente. Actual: ${currentStock}. ¿Continuar?`)) return; }
            newStock -= quantity; movementQty = -quantity;
        } else if (this.currentMovementType === 'adjust') { movementQty = quantity - currentStock; newStock = quantity; }
        try {
            const stockByWarehouse = { ...(p.stockByWarehouse || {}) };
            stockByWarehouse[warehouseId] = Math.max(0, newStock);
            await db.collection('stock_products').doc(p.id).update({ stockByWarehouse: stockByWarehouse, updatedAt: new Date().toISOString() });
            await db.collection('stock_movements').add({
                productId: p.id, warehouseId: warehouseId, type: this.currentMovementType, quantity: movementQty,
                previousStock: currentStock, newStock: Math.max(0, newStock), reason: reason, notes: notes,
                priceUnit: p.priceBuy || 0, userId: this.currentUser?.uid, createdAt: new Date().toISOString()
            });
            const modal = document.getElementById('modal-movement');
            if (modal) modal.classList.remove('show');
            this.updateSync('synced', '✅ Movimiento registrado');
        } catch (err) {
            console.error('Error guardando movimiento:', err);
            alert('Error: ' + err.message);
        }
    }

    // ✅ FIX: Validar permisos de rol
    async deleteProduct() {
        if (!this.currentProductId) return;
        if (this.userRole !== 'admin') {
            alert('⚠️ Solo los administradores pueden eliminar productos');
            return;
        }
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) return;
        if (!confirm(`¿Eliminar producto "${p.name}"?\n\n⚠️ Esta acción no se puede deshacer.`)) return;
        try {
            if (p.photos && p.photos.length > 0) await this.deleteOldPhotos(p.id, p.photos);
            await db.collection('stock_products').doc(p.id).delete();
            this.updateSync('synced', '🗑️ Producto eliminado');
            this.nav('products');
        } catch (err) {
            console.error('Error eliminando producto:', err);
            alert('Error: ' + err.message);
        }
    }

    renderWarehouses() {
        const list = document.getElementById('warehouses-list');
        if (!list) return;
        if (this.warehouses.length === 0) {
            list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🏢</div><div class="empty-state-text">No hay almacenes</div><div class="empty-state-sub">Crea tu primer almacén</div></div>`;
            return;
        }
        list.innerHTML = this.warehouses.map(w => {
            const productsInWarehouse = this.products.filter(p => p.stockByWarehouse?.[w.id] !== undefined).length;
            const totalStock = this.products.reduce((sum, p) => sum + (p.stockByWarehouse?.[w.id] || 0), 0);
            return `<div class="warehouse-card" onclick="stock.editWarehouse('${w.id}')"><div class="warehouse-header"><div><div class="warehouse-name">🏢 ${w.name}</div><div class="warehouse-location">${w.location || 'Sin ubicación'}</div></div></div>${w.responsible ? `<div style="font-size:12px; color:var(--text-light)">👤 ${w.responsible}</div>` : ''}<div class="warehouse-stats"><div class="warehouse-stat"><div class="warehouse-stat-value">${productsInWarehouse}</div><div class="warehouse-stat-label">Productos</div></div><div class="warehouse-stat"><div class="warehouse-stat-value">${totalStock}</div><div class="warehouse-stat-label">Unidades</div></div></div></div>`;
        }).join('');
    }

    newWarehouse() {
        const title = document.getElementById('warehouse-modal-title');
        if (title) title.textContent = 'Nuevo Almacén';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('wh-name', ''); set('wh-location', ''); set('wh-responsible', ''); set('wh-notes', '');
        const modal = document.getElementById('modal-warehouse');
        if (modal) { modal.dataset.warehouseId = ''; modal.classList.add('show'); }
    }

    editWarehouse(warehouseId) {
        const w = this.warehouses.find(x => x.id === warehouseId);
        if (!w) return;
        const title = document.getElementById('warehouse-modal-title');
        if (title) title.textContent = 'Editar Almacén';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('wh-name', w.name || ''); set('wh-location', w.location || ''); set('wh-responsible', w.responsible || ''); set('wh-notes', w.notes || '');
        const modal = document.getElementById('modal-warehouse');
        if (modal) { modal.dataset.warehouseId = warehouseId; modal.classList.add('show'); }
    }

    async saveWarehouse() {
        const modal = document.getElementById('modal-warehouse');
        const warehouseId = modal?.dataset.warehouseId;
        const get = (id) => document.getElementById(id)?.value.trim() || '';
        const data = { name: get('wh-name'), location: get('wh-location'), responsible: get('wh-responsible'), notes: get('wh-notes'), updatedAt: new Date().toISOString() };
        if (!data.name) { alert('⚠️ El nombre es obligatorio'); return; }
        try {
            if (warehouseId) {
                await db.collection('stock_warehouses').doc(warehouseId).update(data);
                this.updateSync('synced', '✅ Almacén actualizado');
            } else {
                await db.collection('stock_warehouses').add({ ...data, createdAt: new Date().toISOString(), active: true });
                this.updateSync('synced', '✅ Almacén creado');
            }
            if (modal) modal.classList.remove('show');
        } catch (err) {
            console.error('Error guardando almacén:', err);
            alert('Error: ' + err.message);
        }
    }

    renderSuppliers() { this.filterSuppliers(); }

    filterSuppliers() {
        const search = (document.getElementById('supplier-search')?.value || '').toLowerCase();
        let filtered = this.suppliers.filter(s => {
            if (!search) return true;
            return (s.name || '').toLowerCase().includes(search) || (s.cif || '').toLowerCase().includes(search) || (s.contactPerson || '').toLowerCase().includes(search);
        });
        const list = document.getElementById('suppliers-list');
        if (!list) return;
        if (filtered.length === 0) {
            list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🚚</div><div class="empty-state-text">${this.suppliers.length === 0 ? 'No hay proveedores' : 'Sin resultados'}</div><div class="empty-state-sub">${this.suppliers.length === 0 ? 'Añade tu primer proveedor' : 'Prueba con otra búsqueda'}</div></div>`;
            return;
        }
        list.innerHTML = filtered.map(s => `<div class="supplier-card" onclick="stock.editSupplier('${s.id}')"><div class="supplier-name">🚚 ${s.name}</div><div class="supplier-meta">${s.cif ? `<span>NIF: ${s.cif}</span>` : ''}${s.phone ? `<span>📞 ${s.phone}</span>` : ''}${s.contactPerson ? `<span>👤 ${s.contactPerson}</span>` : ''}${s.deliveryDays ? `<span>📅 ${s.deliveryDays} días</span>` : ''}</div></div>`).join('');
    }

    newSupplier() {
        const title = document.getElementById('supplier-modal-title');
        if (title) title.textContent = 'Nuevo Proveedor';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('sp-name', ''); set('sp-cif', ''); set('sp-phone', ''); set('sp-email', ''); set('sp-address', ''); set('sp-contact', ''); set('sp-delivery-days', '2'); set('sp-notes', '');
        const modal = document.getElementById('modal-supplier');
        if (modal) { modal.dataset.supplierId = ''; modal.classList.add('show'); }
    }

    editSupplier(supplierId) {
        const s = this.suppliers.find(x => x.id === supplierId);
        if (!s) return;
        const title = document.getElementById('supplier-modal-title');
        if (title) title.textContent = 'Editar Proveedor';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('sp-name', s.name || ''); set('sp-cif', s.cif || ''); set('sp-phone', s.phone || ''); set('sp-email', s.email || ''); set('sp-address', s.address || ''); set('sp-contact', s.contactPerson || ''); set('sp-delivery-days', s.deliveryDays || 2); set('sp-notes', s.notes || '');
        const modal = document.getElementById('modal-supplier');
        if (modal) { modal.dataset.supplierId = supplierId; modal.classList.add('show'); }
    }

    async saveSupplier() {
        const modal = document.getElementById('modal-supplier');
        const supplierId = modal?.dataset.supplierId;
        const get = (id) => document.getElementById(id)?.value.trim() || '';
        const data = { name: get('sp-name'), cif: get('sp-cif'), phone: get('sp-phone'), email: get('sp-email'), address: get('sp-address'), contactPerson: get('sp-contact'), deliveryDays: parseInt(document.getElementById('sp-delivery-days')?.value) || 0, notes: get('sp-notes'), updatedAt: new Date().toISOString() };
        if (!data.name) { alert('⚠️ El nombre es obligatorio'); return; }
        try {
            if (supplierId) {
                await db.collection('stock_suppliers').doc(supplierId).update(data);
                this.updateSync('synced', '✅ Proveedor actualizado');
            } else {
                await db.collection('stock_suppliers').add({ ...data, createdAt: new Date().toISOString(), active: true });
                this.updateSync('synced', '✅ Proveedor creado');
            }
            if (modal) modal.classList.remove('show');
        } catch (err) {
            console.error('Error guardando proveedor:', err);
            alert('Error: ' + err.message);
        }
    }

    openAdvancedSearch() {
        this.updateAdvancedSearchCategories();
        document.getElementById('modal-advanced-search').classList.add('show');
    }

    clearAdvancedSearch() {
        document.getElementById('adv-name').value = '';
        document.getElementById('adv-price-min').value = '';
        document.getElementById('adv-price-max').value = '';
        document.getElementById('adv-stock-min').value = '';
        document.getElementById('adv-stock-max').value = '';
        document.getElementById('adv-category').value = '';
        document.getElementById('adv-warehouse').value = '';
        document.getElementById('adv-only-low-stock').checked = false;
        document.getElementById('adv-only-no-stock').checked = false;
        document.getElementById('adv-only-with-photo').checked = false;
    }

    applyAdvancedSearch() {
        const name = (document.getElementById('adv-name')?.value || '').toLowerCase();
        const priceMin = parseFloat(document.getElementById('adv-price-min')?.value);
        const priceMax = parseFloat(document.getElementById('adv-price-max')?.value);
        const stockMin = parseInt(document.getElementById('adv-stock-min')?.value);
        const stockMax = parseInt(document.getElementById('adv-stock-max')?.value);
        const category = document.getElementById('adv-category')?.value || '';
        const warehouse = document.getElementById('adv-warehouse')?.value || '';
        const onlyLow = document.getElementById('adv-only-low-stock')?.checked;
        const onlyNo = document.getElementById('adv-only-no-stock')?.checked;
        const onlyPhoto = document.getElementById('adv-only-with-photo')?.checked;
        
        this.filteredProducts = this.products.filter(p => {
            if (p.active === false) return false;
            if (name && !(p.name || '').toLowerCase().includes(name)) return false;
            if (!isNaN(priceMin) && (p.priceSell || 0) < priceMin) return false;
            if (!isNaN(priceMax) && (p.priceSell || 0) > priceMax) return false;
            if (category && p.categoryId !== category) return false;
            if (warehouse && !p.stockByWarehouse?.[warehouse]) return false;
            const totalStock = this.getProductTotalStock(p);
            if (!isNaN(stockMin) && totalStock < stockMin) return false;
            if (!isNaN(stockMax) && totalStock > stockMax) return false;
            if (onlyLow && totalStock > (p.stockMin ?? p.minStock ?? 5)) return false;
            if (onlyNo && totalStock !== 0) return false;
            if (onlyPhoto && (!p.photos || p.photos.length === 0)) return false;
            return true;
        });
        
        this.displayedProductsCount = this.PAGE_SIZE;
        document.getElementById('modal-advanced-search').classList.remove('show');
        document.getElementById('product-search').value = `[Filtro avanzado: ${this.filteredProducts.length} resultados]`;
        this.renderProductList();
    }

    // ✅ FIX: Parser CSV robusto que maneja comas y comillas
    exportCSV() {
        const headers = ['nombre', 'codigo', 'barcode', 'categoria', 'marca', 'referencia', 'precioCompra', 'precioVenta', 'stockMin', 'stockMax', 'ubicacion', 'notas', 'stockTotal'];
        const rows = this.products.map(p => {
            const category = this.categories.find(c => c.id === p.categoryId);
            return [
                p.name || '', p.code || '', p.barcode || '',
                category?.name || '', p.brand || '', p.reference || '',
                p.priceBuy || 0, p.priceSell || 0,
                p.stockMin ?? p.minStock ?? 5, p.stockMax ?? 100,
                p.location || '', p.notes || '',
                this.getProductTotalStock(p)
            ];
        });
        let csv = '\uFEFF' + headers.join(',') + '\n';
        rows.forEach(row => {
            csv += row.map(v => {
                const str = String(v);
                if (str.includes(',') || str.includes('"') || str.includes('\n')) {
                    return `"${str.replace(/"/g, '""')}"`;
                }
                return str;
            }).join(',') + '\n';
        });
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `stock_catalogo_${new Date().toISOString().split('T')[0]}.csv`;
        link.click();
        this.updateSync('synced', '✅ CSV exportado');
    }

    exportReportCSV() {
        const headers = ['nombre', 'codigo', 'stockTotal', 'valorTotal', 'precioCompra', 'precioVenta', 'margen', 'categoria', 'almacen'];
        const rows = this.products.filter(p => p.active !== false).map(p => {
            const totalStock = this.getProductTotalStock(p);
            const totalValue = totalStock * (p.priceBuy || 0);
            const margin = p.priceSell > 0 ? ((p.priceSell - p.priceBuy) / p.priceSell * 100) : 0;
            const category = this.categories.find(c => c.id === p.categoryId);
            const warehouse = this.warehouses.find(w => w.id === p.warehouseId);
            return [p.name || '', p.code || '', totalStock, totalValue.toFixed(2), p.priceBuy || 0, p.priceSell || 0, margin.toFixed(2), category?.name || '', warehouse?.name || ''];
        });
        let csv = '\uFEFF' + headers.join(',') + '\n';
        rows.forEach(row => {
            csv += row.map(v => {
                const str = String(v);
                if (str.includes(',') || str.includes('"') || str.includes('\n')) {
                    return `"${str.replace(/"/g, '""')}"`;
                }
                return str;
            }).join(',') + '\n';
        });
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `stock_informe_${new Date().toISOString().split('T')[0]}.csv`;
        link.click();
        this.updateSync('synced', '✅ Informe exportado');
    }

    importCSV() {
        document.getElementById('csv-import-hidden').click();
    }

    handleCSVFile(input) {
        if (!input.files || !input.files[0]) return;
        const file = input.files[0];
        const reader = new FileReader();
        reader.onload = (e) => {
            const text = e.target.result;
            const lines = this.parseCSV(text);
            if (lines.length < 2) {
                alert('⚠️ El archivo CSV está vacío o no tiene el formato correcto');
                return;
            }
            const preview = document.getElementById('import-preview');
            const count = document.getElementById('import-count');
            if (preview && count) {
                count.textContent = lines.length - 1;
                preview.style.display = 'block';
            }
            this._csvData = lines;
        };
        reader.readAsText(file);
        document.getElementById('modal-import-csv').classList.add('show');
    }

    // ✅ FIX: Parser CSV robusto
    parseCSV(text) {
        const rows = [];
        let currentRow = [];
        let currentField = '';
        let inQuotes = false;
        
        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            const nextChar = text[i + 1];
            
            if (inQuotes) {
                if (char === '"' && nextChar === '"') {
                    currentField += '"';
                    i++;
                } else if (char === '"') {
                    inQuotes = false;
                } else {
                    currentField += char;
                }
            } else {
                if (char === '"') {
                    inQuotes = true;
                } else if (char === ',') {
                    currentRow.push(currentField.trim());
                    currentField = '';
                } else if (char === '\n' || char === '\r') {
                    if (char === '\r' && nextChar === '\n') i++;
                    currentRow.push(currentField.trim());
                    if (currentRow.length > 0 && currentRow.some(f => f !== '')) {
                        rows.push(currentRow);
                    }
                    currentRow = [];
                    currentField = '';
                } else {
                    currentField += char;
                }
            }
        }
        
        if (currentField || currentRow.length > 0) {
            currentRow.push(currentField.trim());
            rows.push(currentRow);
        }
        
        return rows;
    }

    async processCSVImport() {
        if (!this._csvData || this._csvData.length < 2) {
            alert('⚠️ No hay datos para importar');
            return;
        }
        if (!confirm(`¿Importar ${this._csvData.length - 1} productos?\n\nEsta acción creará nuevos productos en tu inventario.`)) return;
        
        try {
            const headers = this._csvData[0].map(h => h.toLowerCase().replace(/"/g, '').trim());
            let imported = 0;
            let errors = 0;
            
            for (let i = 1; i < this._csvData.length; i++) {
                const row = this._csvData[i];
                if (row.length < headers.length) { errors++; continue; }
                
                const rowObj = {};
                headers.forEach((h, idx) => { rowObj[h] = row[idx] || ''; });
                
                const category = this.categories.find(c => c.name.toLowerCase() === (rowObj.categoria || '').toLowerCase());
                const warehouse = this.warehouses[0];
                
                const data = {
                    name: rowObj.nombre || 'Sin nombre',
                    code: (rowObj.codigo || `IMP-${Date.now()}-${i}`).toUpperCase(),
                    barcode: rowObj.barcode || '',
                    categoryId: category?.id || '',
                    brand: rowObj.marca || '',
                    reference: rowObj.referencia || '',
                    priceBuy: parseFloat(rowObj.precioCompra) || 0,
                    priceSell: parseFloat(rowObj.precioVenta) || 0,
                    stockMin: parseInt(rowObj.stockMin) || 5,
                    stockMax: parseInt(rowObj.stockMax) || 100,
                    location: rowObj.ubicacion || '',
                    warehouseId: warehouse?.id || '',
                    supplierId: '',
                    notes: rowObj.notas || '',
                    stockByWarehouse: {},
                    photos: [],
                    active: true,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    priceHistory: [{ date: new Date().toISOString(), priceBuy: parseFloat(rowObj.precioCompra) || 0, priceSell: parseFloat(rowObj.precioVenta) || 0 }]
                };
                
                if (warehouse?.id) {
                    data.stockByWarehouse[warehouse.id] = 0;
                }
                
                try {
                    await db.collection('stock_products').add(data);
                    imported++;
                } catch (err) {
                    console.error('Error importando fila:', err);
                    errors++;
                }
            }
            
            document.getElementById('modal-import-csv').classList.remove('show');
            this.updateSync('synced', `✅ ${imported} productos importados (${errors} errores)`);
            alert(`✅ ${imported} productos importados correctamente\n⚠️ ${errors} errores`);
        } catch (err) {
            console.error('Error importando CSV:', err);
            alert('Error: ' + err.message);
        }
    }

    async openScanner(context = 'search') {
        if (typeof Html5Qrcode === 'undefined') {
            alert('⚠️ El escáner de códigos no está disponible. Verifica tu conexión a internet.');
            return;
        }
        this.scannerContext = context;
        const modal = document.getElementById('modal-scanner');
        if (modal) modal.classList.add('show');
        try {
            if (this.scanner) await this.scanner.clear();
            this.scanner = new Html5Qrcode("scanner-reader");
            const config = { fps: 10, qrbox: { width: 250, height: 150 }, aspectRatio: 1.0 };
            await this.scanner.start({ facingMode: "environment" }, config, (decodedText) => this.onBarcodeScanned(decodedText), () => {});
        } catch (err) {
            console.error('Error iniciando escáner:', err);
            if (err.name === 'NotAllowedError' || err.message.includes('Permission')) {
                alert('⚠️ Permiso de cámara denegado. Actívalo en los ajustes de tu navegador.');
            } else {
                alert('No se pudo acceder a la cámara. Usa el campo de texto manual.');
            }
        }
    }

    async closeScanner() {
        if (this.scanner) {
            try { await this.scanner.stop(); await this.scanner.clear(); } catch (e) {}
            this.scanner = null;
        }
        const modal = document.getElementById('modal-scanner');
        if (modal) modal.classList.remove('show');
        const input = document.getElementById('scanner-manual-input');
        if (input) input.value = '';
    }

    async onBarcodeScanned(code) {
        if (navigator.vibrate) navigator.vibrate(100);
        await this.closeScanner();
        const product = this.products.find(p => p.barcode === code);
        if (product) {
            this.viewProduct(product.id);
        } else {
            if (this.scannerContext === 'product-form' && this._scanTargetField) {
                const field = document.getElementById(this._scanTargetField);
                if (field) field.value = code;
            } else {
                // ✅ FIX: Mensaje claro cuando no se encuentra el producto
                alert(`📷 Código escaneado: ${code}\n\nNo se encontró ningún producto con este código.\n\nPuedes crear un nuevo producto con este código de barras.`);
            }
        }
    }

    handleManualScan() {
        const input = document.getElementById('scanner-manual-input');
        const code = input?.value.trim();
        if (code) this.onBarcodeScanned(code);
    }

    scanProduct() {
        if (!this.currentProductId) return;
        this.openScanner('product');
    }

    scanBarcode(fieldId) {
        this.scannerContext = 'product-form';
        this._scanTargetField = fieldId;
        const modal = document.getElementById('modal-scanner');
        if (modal) modal.classList.add('show');
        try {
            if (this.scanner) this.scanner.clear();
            this.scanner = new Html5Qrcode("scanner-reader");
            const config = { fps: 10, qrbox: { width: 250, height: 150 } };
            this.scanner.start({ facingMode: "environment" }, config, async (decodedText) => {
                if (navigator.vibrate) navigator.vibrate(100);
                const field = document.getElementById(fieldId);
                if (field) field.value = decodedText;
                await this.closeScanner();
            }, () => {});
        } catch (err) {
            console.error('Error escáner:', err);
        }
    }
}

const stock = new StockApp();
stock.init().then(() => {
    console.log('✅ StockApp Premium inicializada correctamente');
}).catch(err => {
    console.error('❌ Error inicializando StockApp:', err);
});

document.addEventListener('DOMContentLoaded', () => {
    const mvWarehouse = document.getElementById('mv-warehouse');
    const mvQuantity = document.getElementById('mv-quantity');
    if (mvWarehouse) mvWarehouse.addEventListener('change', () => stock.updateMovementPreview());
    if (mvQuantity) mvQuantity.addEventListener('input', () => stock.updateMovementPreview());
});

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' })
            .then(r => console.log('✅ SW Stock:', r.scope))
            .catch(e => console.error('❌ SW:', e));
    });
}