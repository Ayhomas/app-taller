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
    console.log('✅ Firebase Stock inicializado (con Storage)');
} catch (err) {
    console.error('❌ Firebase error:', err.message);
}

class StockApp {
    constructor() {
        this.currentUser = null;
        this.products = [];
        this.warehouses = [];
        this.suppliers = [];
        this.categories = [];
        this.movements = [];
        this.currentProductId = null;
        this.currentMovementType = 'in';
        this.scanner = null;
        this.scannerContext = null;
        
        // ✅ NUEVO: Gestión de fotos
        this.tempPhotos = []; // Fotos temporales en formulario (base64)
        this.existingPhotos = []; // Fotos ya guardadas (URLs)
        this.currentPhotoIndex = 0; // Para vista ampliada
        this.MAX_PHOTOS = 5;
        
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
        
        auth.onAuthStateChanged((user) => {
            if (user) {
                this.currentUser = user;
                const userAvatar = document.getElementById('user-avatar');
                const userEmailDisplay = document.getElementById('user-email-display');
                if (userAvatar && userEmailDisplay) {
                    const email = user.email || '';
                    userAvatar.textContent = email.charAt(0).toUpperCase();
                    userEmailDisplay.textContent = email.split('@')[0];
                }
                const loginScreen = document.getElementById('screen-login');
                const mainScreen = document.getElementById('screen-main');
                if (loginScreen) loginScreen.classList.remove('active');
                if (mainScreen) mainScreen.classList.add('active');
                this.loadInitialData();
            } else {
                this.currentUser = null;
                document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
                const loginScreen = document.getElementById('screen-login');
                if (loginScreen) loginScreen.classList.add('active');
            }
        });
        
        this.setupMovementListeners();
        this.setupMarginPreview();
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
            const buy = parseFloat(pfBuy?.value) || 0;
            const sell = parseFloat(pfSell?.value) || 0;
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
                await db.collection('stock_categories').add({
                    ...cat,
                    createdAt: new Date().toISOString()
                });
            }
        }
        
        const whSnap = await db.collection('stock_warehouses').get();
        if (whSnap.empty) {
            await db.collection('stock_warehouses').add({
                name: 'Almacén Principal',
                location: 'Taller',
                responsible: '',
                notes: '',
                createdAt: new Date().toISOString(),
                active: true
            });
        }
    }

    setupListeners() {
        this.productsListener = db.collection('stock_products').onSnapshot((snap) => {
            this.products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            this.refreshCurrentView();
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
        });
        
        this.movementsListener = db.collection('stock_movements')
            .orderBy('createdAt', 'desc')
            .limit(100)
            .onSnapshot((snap) => {
                this.movements = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                this.refreshCurrentView();
            });
    }

    refreshCurrentView() {
        if (document.getElementById('screen-products')?.classList.contains('active')) this.renderProducts();
        if (document.getElementById('screen-dashboard')?.classList.contains('active')) this.renderDashboard();
        if (document.getElementById('screen-product-detail')?.classList.contains('active')) this.renderProductDetail();
        if (document.getElementById('screen-warehouses')?.classList.contains('active')) this.renderWarehouses();
        if (document.getElementById('screen-suppliers')?.classList.contains('active')) this.renderSuppliers();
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

    // ============ AUTH ============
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
        const loginError = document.getElementById('login-error');
        const regError = document.getElementById('reg-error');
        if (loginError) loginError.style.display = 'none';
        if (regError) regError.style.display = 'none';
    }

    async login() {
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;
        const errorEl = document.getElementById('login-error');
        
        if (!email || !password) {
            if (errorEl) {
                errorEl.innerText = '⚠️ Completa todos los campos';
                errorEl.style.display = 'block';
            }
            return;
        }
        
        try {
            this.updateSync('syncing', 'Iniciando sesión...');
            await auth.signInWithEmailAndPassword(email, password);
        } catch (error) {
            let msg = 'Error al iniciar sesión.';
            if (error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') msg = 'Correo o contraseña incorrectos.';
            else if (error.code === 'auth/invalid-email') msg = 'Email no válido.';
            if (errorEl) {
                errorEl.innerText = '❌ ' + msg;
                errorEl.style.display = 'block';
            }
        }
    }

    async register() {
        const email = document.getElementById('reg-email').value.trim();
        const password = document.getElementById('reg-password').value;
        const errorEl = document.getElementById('reg-error');
        
        if (!email || !password) {
            if (errorEl) {
                errorEl.innerText = '⚠️ Completa todos los campos';
                errorEl.style.display = 'block';
            }
            return;
        }
        if (password.length < 6) {
            if (errorEl) {
                errorEl.innerText = '⚠️ Mínimo 6 caracteres';
                errorEl.style.display = 'block';
            }
            return;
        }
        try {
            this.updateSync('syncing', 'Creando cuenta...');
            await auth.createUserWithEmailAndPassword(email, password);
        } catch (error) {
            let msg = 'Error al crear cuenta.';
            if (error.code === 'auth/email-already-in-use') msg = 'Email ya registrado.';
            if (errorEl) {
                errorEl.innerText = '❌ ' + msg;
                errorEl.style.display = 'block';
            }
        }
    }

    async logout() {
        if (!confirm('¿Cerrar sesión?')) return;
        try {
            if (this.productsListener) this.productsListener();
            if (this.warehousesListener) this.warehousesListener();
            if (this.suppliersListener) this.suppliersListener();
            if (this.movementsListener) this.movementsListener();
            await auth.signOut();
        } catch (error) {
            console.error('Error logout:', error);
        }
    }

    // ============ NAVEGACIÓN ============
    nav(screen) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        const target = document.getElementById(`screen-${screen}`);
        if (target) target.classList.add('active');
        window.scrollTo(0, 0);
        
        if (screen === 'dashboard') this.renderDashboard();
        if (screen === 'products') this.renderProducts();
        if (screen === 'warehouses') this.renderWarehouses();
        if (screen === 'suppliers') this.renderSuppliers();
    }

    // ============ DASHBOARD ============
    renderDashboard() {
        const totalProducts = this.products.length;
        let totalStockValue = 0;
        let lowStockCount = 0;
        let noStockCount = 0;
        
        this.products.forEach(p => {
            const totalStock = this.getProductTotalStock(p);
            totalStockValue += totalStock * (p.priceBuy || 0);
            if (totalStock === 0) noStockCount++;
            else if (totalStock <= (p.stockMin || 5)) lowStockCount++;
        });
        
        const today = new Date().toDateString();
        const todayMovements = this.movements.filter(m => 
            new Date(m.createdAt).toDateString() === today
        ).length;
        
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
                return total <= (p.stockMin || 5);
            }).slice(0, 5);
            
            if (lowStockProducts.length === 0) {
                alertsList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px">✅ Todo el stock está en niveles óptimos</p>';
            } else {
                alertsList.innerHTML = lowStockProducts.map(p => {
                    const total = this.getProductTotalStock(p);
                    const isCritical = total === 0;
                    return `
                        <div class="alert-item ${isCritical ? 'critical' : ''}" onclick="stock.viewProduct('${p.id}')">
                            <span class="alert-icon">${isCritical ? '🚨' : '⚠️'}</span>
                            <div class="alert-info">
                                <div class="alert-name">${p.name}</div>
                                <div class="alert-detail">${p.code} · Mín: ${p.stockMin || 5}</div>
                            </div>
                            <div class="alert-qty">${total}</div>
                        </div>
                    `;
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
                    return `
                        <div class="movement-item ${m.type}">
                            <span class="movement-icon">${icon}</span>
                            <div class="movement-info">
                                <div class="movement-reason">${product?.name || 'Producto'}</div>
                                <div class="movement-date">${warehouse?.name || ''} · ${new Date(m.createdAt).toLocaleString('es-ES', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'})}</div>
                            </div>
                            <div class="movement-qty ${m.type}">${sign}${m.quantity}</div>
                        </div>
                    `;
                }).join('');
            }
        }
    }

    getProductTotalStock(product) {
        if (!product.stockByWarehouse) return 0;
        return Object.values(product.stockByWarehouse).reduce((sum, qty) => sum + (qty || 0), 0);
    }

    // ============ PRODUCTOS ============
    renderProducts() {
        this.filterProducts();
    }

    filterProducts() {
        const search = (document.getElementById('product-search')?.value || '').toLowerCase();
        const warehouseFilter = document.getElementById('filter-warehouse')?.value || '';
        const stockFilter = document.getElementById('filter-stock')?.value || '';
        const activeCategory = document.querySelector('.filter-chip.active')?.dataset.category || '';
        
        let filtered = this.products.filter(p => {
            if (search) {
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
                if (stockFilter === 'out' && total !== 0) return false;
                if (stockFilter === 'low' && (total === 0 || total > (p.stockMin || 5))) return false;
                if (stockFilter === 'ok' && total <= (p.stockMin || 5)) return false;
            }
            return true;
        });
        
        filtered.sort((a, b) => {
            const stockA = this.getProductTotalStock(a);
            const stockB = this.getProductTotalStock(b);
            if (stockA === 0 && stockB !== 0) return -1;
            if (stockA !== 0 && stockB === 0) return 1;
            if (stockA <= (a.stockMin || 5) && stockB > (b.stockMin || 5)) return -1;
            if (stockA > (a.stockMin || 5) && stockB <= (b.stockMin || 5)) return 1;
            return (a.name || '').localeCompare(b.name || '');
        });
        
        const list = document.getElementById('products-list');
        if (!list) return;
        
        if (filtered.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">📦</div>
                    <div class="empty-state-text">${this.products.length === 0 ? 'No hay productos' : 'Sin resultados'}</div>
                    <div class="empty-state-sub">${this.products.length === 0 ? 'Crea tu primer producto' : 'Prueba con otros filtros'}</div>
                </div>
            `;
            return;
        }
        
        list.innerHTML = filtered.map(p => {
            const totalStock = this.getProductTotalStock(p);
            const minStock = p.stockMin || 5;
            let stockClass = 'ok';
            if (totalStock === 0) stockClass = 'out';
            else if (totalStock <= minStock) stockClass = 'low';
            
            const category = this.categories.find(c => c.id === p.categoryId);
            const mainPhoto = p.photos?.[0] || null;
            
            return `
                <div class="product-card ${stockClass === 'out' ? 'no-stock' : stockClass === 'low' ? 'low-stock' : ''}" onclick="stock.viewProduct('${p.id}')">
                    <div class="product-card-photo">
                        ${mainPhoto ? `<img src="${mainPhoto}" alt="${p.name}">` : `<span class="photo-fallback">${category?.icon || '📦'}</span>`}
                    </div>
                    <div class="product-info">
                        <div class="product-name">${p.name}</div>
                        <div class="product-meta">
                            <span class="product-code-tag">${p.code}</span>
                            ${p.brand ? `<span>${p.brand}</span>` : ''}
                        </div>
                    </div>
                    <div class="product-stock-info">
                        <div class="product-stock-value ${stockClass}">${totalStock}</div>
                        <div class="product-stock-label">uds</div>
                    </div>
                </div>
            `;
        }).join('');
    }

    renderCategoryFilters() {
        const container = document.getElementById('category-filters');
        if (!container) return;
        
        container.innerHTML = `
            <div class="filter-chip active" data-category="" onclick="stock.setCategoryFilter(this, '')">Todas</div>
            ${this.categories.map(c => `
                <div class="filter-chip" data-category="${c.id}" onclick="stock.setCategoryFilter(this, '${c.id}')">${c.icon} ${c.name}</div>
            `).join('')}
        `;
    }

    setCategoryFilter(el, categoryId) {
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
        el.classList.add('active');
        this.filterProducts();
    }

    updateWarehouseSelects() {
        const selects = ['filter-warehouse', 'pf-warehouse', 'mv-warehouse'];
        selects.forEach(id => {
            const select = document.getElementById(id);
            if (!select) return;
            
            const currentValue = select.value;
            const isFirstOption = id === 'filter-warehouse';
            
            select.innerHTML = isFirstOption ? '<option value="">Todos los almacenes</option>' : '';
            this.warehouses.forEach(w => {
                select.innerHTML += `<option value="${w.id}">${w.name}</option>`;
            });
            
            if (currentValue) select.value = currentValue;
        });
    }

    updateSupplierSelects() {
        const select = document.getElementById('pf-supplier');
        if (!select) return;
        
        const currentValue = select.value;
        select.innerHTML = '<option value="">Sin proveedor asignado</option>';
        this.suppliers.forEach(s => {
            select.innerHTML += `<option value="${s.id}">${s.name}</option>`;
        });
        if (currentValue) select.value = currentValue;
    }

    updateCategorySelects() {
        const select = document.getElementById('pf-category');
        if (!select) return;
        
        const currentValue = select.value;
        select.innerHTML = '<option value="">Seleccionar...</option>';
        this.categories.forEach(c => {
            select.innerHTML += `<option value="${c.id}">${c.icon} ${c.name}</option>`;
        });
        if (currentValue) select.value = currentValue;
    }

    // ✅ NUEVO: Resetear fotos al crear nuevo producto
    newProduct() {
        this.currentProductId = null;
        this.tempPhotos = [];
        this.existingPhotos = [];
        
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

    // ✅ NUEVO: Cargar fotos al editar producto
    editProduct() {
        if (!this.currentProductId) return;
        const p = this.products.find(x => x.id === this.currentProductId);
        if (!p) return;
        
        this.tempPhotos = [];
        this.existingPhotos = [...(p.photos || [])];
        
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
        set('pf-stock-min', p.stockMin || 5);
        set('pf-stock-max', p.stockMax || 100);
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
        this.nav('products');
    }

    // ✅ NUEVO: Gestión de fotos del producto
    takeProductPhoto() {
        if (this.getAllPhotos().length >= this.MAX_PHOTOS) {
            alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos por producto`);
            return;
        }
        document.getElementById('product-photo-input').click();
    }

    getAllPhotos() {
        return [...this.existingPhotos, ...this.tempPhotos];
    }

    async handleProductPhoto(input) {
        if (!input.files || !input.files[0]) return;
        
        if (this.getAllPhotos().length >= this.MAX_PHOTOS) {
            alert(`⚠️ Máximo ${this.MAX_PHOTOS} fotos`);
            input.value = '';
            return;
        }
        
        try {
            const compressed = await this.compressImage(input.files[0], 600, 0.6);
            this.tempPhotos.push(compressed);
            this.renderProductPhotosPreview();
        } catch (e) {
            console.error('Error procesando foto:', e);
            alert('Error al procesar la imagen: ' + e.message);
        }
        input.value = '';
    }

    async compressImage(file, maxW, quality) {
        return new Promise((resolve, reject) => {
            if (file.size > 10 * 1024 * 1024) {
                reject(new Error('Imagen muy grande (máx 10MB)'));
                return;
            }
            
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Error leyendo archivo'));
            reader.onload = (e) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Error cargando imagen'));
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let w = img.width, h = img.height;
                    
                    if (w > maxW) {
                        h = Math.round((h * maxW) / w);
                        w = maxW;
                    }
                    if (h > maxW) {
                        w = Math.round((w * maxW) / h);
                        h = maxW;
                    }
                    
                    canvas.width = w;
                    canvas.height = h;
                    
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
        
        const allPhotos = this.getAllPhotos();
        
        if (allPhotos.length === 0) {
            container.innerHTML = '';
            return;
        }
        
        container.innerHTML = allPhotos.map((photo, idx) => {
            const isExisting = idx < this.existingPhotos.length;
            const isMain = idx === 0;
            const removeFn = isExisting 
                ? `stock.removeExistingPhoto(${idx})` 
                : `stock.removeTempPhoto(${idx - this.existingPhotos.length})`;
            
            return `
                <div class="product-photo-thumb">
                    <img src="${photo}" onclick="stock.viewPhotoFullscreen(${idx})" alt="Foto ${idx + 1}">
                    ${isMain ? '<span class="main-badge">Principal</span>' : ''}
                    <button type="button" class="remove-photo" onclick="${removeFn}" title="Eliminar">×</button>
                </div>
            `;
        }).join('');
    }

    removeTempPhoto(idx) {
        if (!confirm('¿Eliminar esta foto?')) return;
        this.tempPhotos.splice(idx, 1);
        this.renderProductPhotosPreview();
    }

    removeExistingPhoto(idx) {
        if (!confirm('¿Eliminar esta foto? Se borrará también del servidor al guardar.')) return;
        this.existingPhotos.splice(idx, 1);
        this.renderProductPhotosPreview();
    }

    // ✅ NUEVO: Subir fotos a Firebase Storage
    async uploadPhotos(productId) {
        const uploadedUrls = [];
        
        // Subir fotos temporales nuevas
        for (let i = 0; i < this.tempPhotos.length; i++) {
            const dataUrl = this.tempPhotos[i];
            const photoId = `${Date.now()}_${i}`;
            const path = `stock_products/${productId}/${photoId}.jpg`;
            
            try {
                // Convertir base64 a blob
                const response = await fetch(dataUrl);
                const blob = await response.blob();
                
                const ref = storage.ref(path);
                await ref.put(blob, {
                    contentType: 'image/jpeg',
                    customMetadata: {
                        productId: productId,
                        uploadedBy: this.currentUser?.uid || 'unknown'
                    }
                });
                
                const url = await ref.getDownloadURL();
                uploadedUrls.push(url);
                
                this.updateSync('syncing', `Subiendo foto ${i + 1}/${this.tempPhotos.length}...`);
            } catch (err) {
                console.error('Error subiendo foto:', err);
                throw new Error('Error al subir foto: ' + err.message);
            }
        }
        
        // Combinar fotos existentes + nuevas
        return [...this.existingPhotos, ...uploadedUrls];
    }

    // ✅ NUEVO: Eliminar fotos antiguas de Storage
    async deleteOldPhotos(productId, photosToDelete) {
        for (const url of photosToDelete) {
            try {
                // Extraer path de la URL
                const urlObj = new URL(url);
                const pathPart = urlObj.pathname;
                // Formato: /v0/b/bucket/o/path%2Fto%2Ffile.jpg
                const match = pathPart.match(/\/o\/(.+?)(\?|$)/);
                if (match) {
                    const path = decodeURIComponent(match[1]);
                    const ref = storage.ref(path);
                    await ref.delete();
                }
            } catch (err) {
                console.warn('No se pudo eliminar foto antigua:', err);
            }
        }
    }

    async saveProduct(e) {
        if (e) e.preventDefault();
        
        const get = (id) => document.getElementById(id)?.value?.trim() || '';
        
        const data = {
            name: get('pf-name'),
            code: get('pf-code').toUpperCase(),
            barcode: get('pf-barcode'),
            categoryId: get('pf-category'),
            brand: get('pf-brand'),
            reference: get('pf-reference'),
            priceBuy: parseFloat(document.getElementById('pf-price-buy')?.value) || 0,
            priceSell: parseFloat(document.getElementById('pf-price-sell')?.value) || 0,
            stockMin: parseInt(document.getElementById('pf-stock-min')?.value) || 5,
            stockMax: parseInt(document.getElementById('pf-stock-max')?.value) || 100,
            location: get('pf-location'),
            warehouseId: get('pf-warehouse'),
            supplierId: get('pf-supplier'),
            notes: get('pf-notes'),
            updatedAt: new Date().toISOString()
        };
        
        try {
            if (this.currentProductId) {
                // Actualizar producto existente
                const existing = this.products.find(p => p.id === this.currentProductId);
                const stockByWarehouse = existing?.stockByWarehouse || {};
                const oldPhotos = existing?.photos || [];
                
                if (existing && existing.warehouseId !== data.warehouseId && data.warehouseId) {
                    const oldWh = existing.warehouseId;
                    const newWh = data.warehouseId;
                    const oldQty = stockByWarehouse[oldWh] || 0;
                    if (oldQty > 0) {
                        stockByWarehouse[newWh] = (stockByWarehouse[newWh] || 0) + oldQty;
                        delete stockByWarehouse[oldWh];
                    }
                }
                
                // Subir nuevas fotos si las hay
                let finalPhotos = [...this.existingPhotos];
                if (this.tempPhotos.length > 0) {
                    this.updateSync('syncing', 'Subiendo fotos...');
                    const newUrls = await this.uploadPhotos(this.currentProductId);
                    finalPhotos = newUrls;
                }
                
                // Eliminar fotos borradas
                const photosToDelete = oldPhotos.filter(url => !finalPhotos.includes(url));
                if (photosToDelete.length > 0) {
                    await this.deleteOldPhotos(this.currentProductId, photosToDelete);
                }
                
                await db.collection('stock_products').doc(this.currentProductId).update({
                    ...data,
                    stockByWarehouse: stockByWarehouse,
                    photos: finalPhotos
                });
                
                this.updateSync('synced', '✅ Producto actualizado');
                this.viewProduct(this.currentProductId);
            } else {
                // Crear nuevo producto
                const stockByWarehouse = {};
                if (data.warehouseId) {
                    stockByWarehouse[data.warehouseId] = 0;
                }
                
                const docRef = await db.collection('stock_products').add({
                    ...data,
                    stockByWarehouse: stockByWarehouse,
                    photos: [],
                    createdAt: new Date().toISOString()
                });
                
                // Subir fotos si las hay
                if (this.tempPhotos.length > 0) {
                    this.updateSync('syncing', 'Subiendo fotos...');
                    const uploadedUrls = await this.uploadPhotos(docRef.id);
                    await db.collection('stock_products').doc(docRef.id).update({
                        photos: uploadedUrls
                    });
                }
                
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
        if (!p) return;
        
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
        set('prod-min-stock', p.stockMin || 0);
        set('prod-buy-price', (p.priceBuy || 0).toFixed(2) + '€');
        
        // ✅ NUEVO: Renderizar galería de fotos
        this.renderProductGallery(p);
        
        // Avatar (solo si no hay fotos)
        const avatarEl = document.getElementById('prod-avatar');
        if (avatarEl) {
            avatarEl.textContent = category?.icon || '📦';
            avatarEl.style.display = (p.photos?.length > 0) ? 'none' : 'flex';
        }
        
        // Stock por almacén
        const warehouseStockList = document.getElementById('prod-warehouse-stock');
        if (warehouseStockList) {
            const stockByWarehouse = p.stockByWarehouse || {};
            
            if (Object.keys(stockByWarehouse).length === 0) {
                warehouseStockList.innerHTML = '<p style="color:var(--text-muted); text-align:center; padding:15px">Sin almacenes asignados</p>';
            } else {
                warehouseStockList.innerHTML = Object.entries(stockByWarehouse).map(([whId, qty]) => {
                    const wh = this.warehouses.find(w => w.id === whId);
                    return `
                        <div class="warehouse-stock-item">
                            <span class="warehouse-stock-name">🏢 ${wh?.name || 'Almacén'}</span>
                            <span class="warehouse-stock-qty">${qty}</span>
                        </div>
                    `;
                }).join('');
            }
        }
        
        // Movimientos
        const productMovements = this.movements.filter(m => m.productId === p.id).slice(0, 10);
        const movementsList = document.getElementById('prod-movements-list');
        
        if (movementsList) {
            if (productMovements.length === 0) {
                movementsList.innerHTML = '<p style="color:var(--text-muted); text-align:center; padding:15px">No hay movimientos registrados</p>';
            } else {
                movementsList.innerHTML = productMovements.map(m => {
                    const wh = this.warehouses.find(w => w.id === m.warehouseId);
                    const icon = m.type === 'in' ? '📥' : m.type === 'out' ? '📤' : '⚖️';
                    const sign = m.quantity > 0 ? '+' : '';
                    const reasonText = {
                        purchase: 'Compra',
                        sale: 'Venta',
                        return: 'Devolución',
                        adjustment: 'Ajuste',
                        damage: 'Merma',
                        transfer: 'Transferencia',
                        other: 'Otro'
                    }[m.reason] || m.reason;
                    return `
                        <div class="movement-item ${m.type}">
                            <span class="movement-icon">${icon}</span>
                            <div class="movement-info">
                                <div class="movement-reason">${reasonText}</div>
                                <div class="movement-date">${wh?.name || ''} · ${new Date(m.createdAt).toLocaleString('es-ES', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'})}${m.notes ? ' · ' + m.notes : ''}</div>
                            </div>
                            <div class="movement-qty ${m.type}">${sign}${m.quantity}</div>
                        </div>
                    `;
                }).join('');
            }
        }
    }

    // ✅ NUEVO: Renderizar galería de fotos en detalle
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
        
        // Foto principal
        const mainPhoto = photos[this.currentPhotoIndex] || photos[0];
        mainEl.innerHTML = `<img src="${mainPhoto}" alt="${p.name}">`;
        
        // Miniaturas
        thumbsEl.innerHTML = photos.map((photo, idx) => `
            <div class="product-gallery-thumb ${idx === this.currentPhotoIndex ? 'active' : ''}" 
                 onclick="stock.setMainPhoto(${idx})">
                <img src="${photo}" alt="Foto ${idx + 1}">
            </div>
        `).join('');
    }

    setMainPhoto(idx) {
        this.currentPhotoIndex = idx;
        const p = this.products.find(x => x.id === this.currentProductId);
        if (p) this.renderProductGallery(p);
    }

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

    closePhotoView() {
        const modal = document.getElementById('modal-photo-view');
        if (modal) modal.classList.remove('show');
    }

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
        const modal = document.getElementById('modal-photo-view');
        const img = document.getElementById('photo-view-img');
        const counter = document.getElementById('photo-view-counter');
        
        const allPhotos = this.getAllPhotos();
        
        if (modal && img && counter) {
            img.src = allPhotos[idx];
            counter.textContent = `${idx + 1} / ${allPhotos.length}`;
            modal.classList.add('show');
        }
    }

    // ============ MOVIMIENTOS ============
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
        
        if (!warehouseId) {
            alert('⚠️ Selecciona un almacén');
            return;
        }
        
        if (quantity <= 0) {
            alert('⚠️ La cantidad debe ser mayor que 0');
            return;
        }
        
        const currentStock = p.stockByWarehouse?.[warehouseId] || 0;
        let newStock = currentStock;
        let movementQty = quantity;
        
        if (this.currentMovementType === 'in') {
            newStock += quantity;
        } else if (this.currentMovementType === 'out') {
            if (quantity > currentStock) {
                if (!confirm(`⚠️ Stock insuficiente. Actual: ${currentStock}. ¿Continuar?`)) return;
            }
            newStock -= quantity;
            movementQty = -quantity;
        } else if (this.currentMovementType === 'adjust') {
            movementQty = quantity - currentStock;
            newStock = quantity;
        }
        
        try {
            const stockByWarehouse = { ...(p.stockByWarehouse || {}) };
            stockByWarehouse[warehouseId] = Math.max(0, newStock);
            
            await db.collection('stock_products').doc(p.id).update({
                stockByWarehouse: stockByWarehouse,
                updatedAt: new Date().toISOString()
            });
            
            await db.collection('stock_movements').add({
                productId: p.id,
                warehouseId: warehouseId,
                type: this.currentMovementType,
                quantity: movementQty,
                previousStock: currentStock,
                newStock: Math.max(0, newStock),
                reason: reason,
                notes: notes,
                priceUnit: p.priceBuy || 0,
                userId: this.currentUser?.uid,
                createdAt: new Date().toISOString()
            });
            
            const modal = document.getElementById('modal-movement');
            if (modal) modal.classList.remove('show');
            this.updateSync('synced', '✅ Movimiento registrado');
        } catch (err) {
            console.error('Error guardando movimiento:', err);
            alert('Error: ' + err.message);
        }
    }

    // ============ ALMACENES ============
    renderWarehouses() {
        const list = document.getElementById('warehouses-list');
        if (!list) return;
        
        if (this.warehouses.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">🏢</div>
                    <div class="empty-state-text">No hay almacenes</div>
                    <div class="empty-state-sub">Crea tu primer almacén</div>
                </div>
            `;
            return;
        }
        
        list.innerHTML = this.warehouses.map(w => {
            const productsInWarehouse = this.products.filter(p => p.stockByWarehouse?.[w.id] !== undefined).length;
            const totalStock = this.products.reduce((sum, p) => sum + (p.stockByWarehouse?.[w.id] || 0), 0);
            
            return `
                <div class="warehouse-card" onclick="stock.editWarehouse('${w.id}')">
                    <div class="warehouse-header">
                        <div>
                            <div class="warehouse-name">🏢 ${w.name}</div>
                            <div class="warehouse-location">${w.location || 'Sin ubicación'}</div>
                        </div>
                    </div>
                    ${w.responsible ? `<div style="font-size:12px; color:var(--text-light)">👤 ${w.responsible}</div>` : ''}
                    <div class="warehouse-stats">
                        <div class="warehouse-stat">
                            <div class="warehouse-stat-value">${productsInWarehouse}</div>
                            <div class="warehouse-stat-label">Productos</div>
                        </div>
                        <div class="warehouse-stat">
                            <div class="warehouse-stat-value">${totalStock}</div>
                            <div class="warehouse-stat-label">Unidades</div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    newWarehouse() {
        const title = document.getElementById('warehouse-modal-title');
        if (title) title.textContent = 'Nuevo Almacén';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('wh-name', '');
        set('wh-location', '');
        set('wh-responsible', '');
        set('wh-notes', '');
        const modal = document.getElementById('modal-warehouse');
        if (modal) {
            modal.dataset.warehouseId = '';
            modal.classList.add('show');
        }
    }

    editWarehouse(warehouseId) {
        const w = this.warehouses.find(x => x.id === warehouseId);
        if (!w) return;
        
        const title = document.getElementById('warehouse-modal-title');
        if (title) title.textContent = 'Editar Almacén';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('wh-name', w.name || '');
        set('wh-location', w.location || '');
        set('wh-responsible', w.responsible || '');
        set('wh-notes', w.notes || '');
        const modal = document.getElementById('modal-warehouse');
        if (modal) {
            modal.dataset.warehouseId = warehouseId;
            modal.classList.add('show');
        }
    }

    async saveWarehouse() {
        const modal = document.getElementById('modal-warehouse');
        const warehouseId = modal?.dataset.warehouseId;
        
        const get = (id) => document.getElementById(id)?.value.trim() || '';
        const data = {
            name: get('wh-name'),
            location: get('wh-location'),
            responsible: get('wh-responsible'),
            notes: get('wh-notes'),
            updatedAt: new Date().toISOString()
        };
        
        if (!data.name) {
            alert('⚠️ El nombre es obligatorio');
            return;
        }
        
        try {
            if (warehouseId) {
                await db.collection('stock_warehouses').doc(warehouseId).update(data);
                this.updateSync('synced', '✅ Almacén actualizado');
            } else {
                await db.collection('stock_warehouses').add({
                    ...data,
                    createdAt: new Date().toISOString(),
                    active: true
                });
                this.updateSync('synced', '✅ Almacén creado');
            }
            if (modal) modal.classList.remove('show');
        } catch (err) {
            console.error('Error guardando almacén:', err);
            alert('Error: ' + err.message);
        }
    }

    // ============ PROVEEDORES ============
    renderSuppliers() {
        this.filterSuppliers();
    }

    filterSuppliers() {
        const search = (document.getElementById('supplier-search')?.value || '').toLowerCase();
        
        let filtered = this.suppliers.filter(s => {
            if (!search) return true;
            return (s.name || '').toLowerCase().includes(search) ||
                   (s.cif || '').toLowerCase().includes(search) ||
                   (s.contactPerson || '').toLowerCase().includes(search);
        });
        
        const list = document.getElementById('suppliers-list');
        if (!list) return;
        
        if (filtered.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">🚚</div>
                    <div class="empty-state-text">${this.suppliers.length === 0 ? 'No hay proveedores' : 'Sin resultados'}</div>
                    <div class="empty-state-sub">${this.suppliers.length === 0 ? 'Añade tu primer proveedor' : 'Prueba con otra búsqueda'}</div>
                </div>
            `;
            return;
        }
        
        list.innerHTML = filtered.map(s => `
            <div class="supplier-card" onclick="stock.editSupplier('${s.id}')">
                <div class="supplier-name">🚚 ${s.name}</div>
                <div class="supplier-meta">
                    ${s.cif ? `<span>NIF: ${s.cif}</span>` : ''}
                    ${s.phone ? `<span>📞 ${s.phone}</span>` : ''}
                    ${s.contactPerson ? `<span>👤 ${s.contactPerson}</span>` : ''}
                    ${s.deliveryDays ? `<span>📅 ${s.deliveryDays} días</span>` : ''}
                </div>
            </div>
        `).join('');
    }

    newSupplier() {
        const title = document.getElementById('supplier-modal-title');
        if (title) title.textContent = 'Nuevo Proveedor';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('sp-name', '');
        set('sp-cif', '');
        set('sp-phone', '');
        set('sp-email', '');
        set('sp-address', '');
        set('sp-contact', '');
        set('sp-delivery-days', '2');
        set('sp-notes', '');
        const modal = document.getElementById('modal-supplier');
        if (modal) {
            modal.dataset.supplierId = '';
            modal.classList.add('show');
        }
    }

    editSupplier(supplierId) {
        const s = this.suppliers.find(x => x.id === supplierId);
        if (!s) return;
        
        const title = document.getElementById('supplier-modal-title');
        if (title) title.textContent = 'Editar Proveedor';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        set('sp-name', s.name || '');
        set('sp-cif', s.cif || '');
        set('sp-phone', s.phone || '');
        set('sp-email', s.email || '');
        set('sp-address', s.address || '');
        set('sp-contact', s.contactPerson || '');
        set('sp-delivery-days', s.deliveryDays || 2);
        set('sp-notes', s.notes || '');
        const modal = document.getElementById('modal-supplier');
        if (modal) {
            modal.dataset.supplierId = supplierId;
            modal.classList.add('show');
        }
    }

    async saveSupplier() {
        const modal = document.getElementById('modal-supplier');
        const supplierId = modal?.dataset.supplierId;
        
        const get = (id) => document.getElementById(id)?.value.trim() || '';
        const data = {
            name: get('sp-name'),
            cif: get('sp-cif'),
            phone: get('sp-phone'),
            email: get('sp-email'),
            address: get('sp-address'),
            contactPerson: get('sp-contact'),
            deliveryDays: parseInt(document.getElementById('sp-delivery-days')?.value) || 0,
            notes: get('sp-notes'),
            updatedAt: new Date().toISOString()
        };
        
        if (!data.name) {
            alert('⚠️ El nombre es obligatorio');
            return;
        }
        
        try {
            if (supplierId) {
                await db.collection('stock_suppliers').doc(supplierId).update(data);
                this.updateSync('synced', '✅ Proveedor actualizado');
            } else {
                await db.collection('stock_suppliers').add({
                    ...data,
                    createdAt: new Date().toISOString(),
                    active: true
                });
                this.updateSync('synced', '✅ Proveedor creado');
            }
            if (modal) modal.classList.remove('show');
        } catch (err) {
            console.error('Error guardando proveedor:', err);
            alert('Error: ' + err.message);
        }
    }

    // ============ ESCÁNER ============
    async openScanner(context = 'search') {
        this.scannerContext = context;
        const modal = document.getElementById('modal-scanner');
        if (modal) modal.classList.add('show');
        
        try {
            if (this.scanner) {
                await this.scanner.clear();
            }
            
            this.scanner = new Html5Qrcode("scanner-reader");
            
            const config = { 
                fps: 10, 
                qrbox: { width: 250, height: 150 },
                aspectRatio: 1.0
            };
            
            await this.scanner.start(
                { facingMode: "environment" },
                config,
                (decodedText) => this.onBarcodeScanned(decodedText),
                () => {}
            );
        } catch (err) {
            console.error('Error iniciando escáner:', err);
            alert('No se pudo acceder a la cámara. Usa el campo de texto manual.');
        }
    }

    async closeScanner() {
        if (this.scanner) {
            try {
                await this.scanner.stop();
                await this.scanner.clear();
            } catch (e) {}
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
                alert(`📷 Código escaneado: ${code}\n\nNo se encontró ningún producto con este código.`);
            }
        }
    }

    handleManualScan() {
        const input = document.getElementById('scanner-manual-input');
        const code = input?.value.trim();
        if (code) {
            this.onBarcodeScanned(code);
        }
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
            
            this.scanner.start(
                { facingMode: "environment" },
                config,
                async (decodedText) => {
                    if (navigator.vibrate) navigator.vibrate(100);
                    const field = document.getElementById(fieldId);
                    if (field) field.value = decodedText;
                    await this.closeScanner();
                },
                () => {}
            );
        } catch (err) {
            console.error('Error escáner:', err);
        }
    }
}

const stock = new StockApp();
stock.init().then(() => {
    console.log('✅ StockApp inicializada');
}).catch(err => {
    console.error('❌ Error inicializando StockApp:', err);
});

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./stock-sw.js', { scope: './' })
            .then(r => console.log('✅ SW:', r.scope))
            .catch(e => console.error('❌ SW:', e));
    });
}