/**
 * db.js - IndexedDB & Cryptography Wrapper for Personal Finance Manager
 * Implements client-side user accounts, transactions, and category budget limits.
 */

(function () {
  const DB_NAME = 'MoneyManagerDB';
  const DB_VERSION = 1;
  let dbInstance = null;

  const FinanceDB = {
    /**
     * Initialize the IndexedDB database
     * @returns {Promise<IDBDatabase>}
     */
    init() {
      return new Promise((resolve, reject) => {
        if (dbInstance) {
          resolve(dbInstance);
          return;
        }

        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = (event) => {
          console.error('Database failed to open:', event.target.error);
          reject(event.target.error);
        };

        request.onsuccess = (event) => {
          dbInstance = event.target.result;
          resolve(dbInstance);
        };

        request.onupgradeneeded = (event) => {
          const db = event.target.result;

          // 1. Users Store
          if (!db.objectStoreNames.contains('users')) {
            const userStore = db.createObjectStore('users', { keyPath: 'id', autoIncrement: true });
            userStore.createIndex('username', 'username', { unique: true });
          }

          // 2. Transactions Store
          if (!db.objectStoreNames.contains('transactions')) {
            const txStore = db.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
            txStore.createIndex('userId', 'userId', { unique: false });
            txStore.createIndex('date', 'date', { unique: false });
          }

          // 3. Budgets Store
          if (!db.objectStoreNames.contains('budgets')) {
            const budgetStore = db.createObjectStore('budgets', { keyPath: 'id', autoIncrement: true });
            budgetStore.createIndex('userId', 'userId', { unique: false });
            budgetStore.createIndex('userId_category', ['userId', 'category'], { unique: true });
          }
        };
      });
    },

    /**
     * Hash a password using SHA-256 via Web Crypto API
     * @param {string} password 
     * @returns {Promise<string>} Hex string of hash
     */
    async hashPassword(password) {
      const msgUint8 = new TextEncoder().encode(password);
      const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
      return hashHex;
    },

    /**
     * Register a new user
     * @param {string} username 
     * @param {string} password 
     * @returns {Promise<object>} User object without password
     */
    async registerUser(username, password) {
      const db = await this.init();
      const cleanUsername = username.trim().toLowerCase();
      if (!cleanUsername || !password) {
        throw new Error('Username dan Password tidak boleh kosong.');
      }

      const passwordHash = await this.hashPassword(password);

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['users'], 'readwrite');
        const store = transaction.objectStore('users');
        const usernameIndex = store.index('username');
        const checkRequest = usernameIndex.get(cleanUsername);

        checkRequest.onsuccess = () => {
          if (checkRequest.result) {
            reject(new Error('Username sudah terdaftar. Silakan pilih username lain.'));
            return;
          }

          const newUser = {
            username: cleanUsername,
            passwordHash,
            createdAt: new Date().toISOString()
          };

          const addRequest = store.add(newUser);

          addRequest.onsuccess = (event) => {
            resolve({
              id: event.target.result,
              username: cleanUsername,
              createdAt: newUser.createdAt
            });
          };

          addRequest.onerror = () => {
            reject(new Error('Gagal menyimpan user ke database.'));
          };
        };

        checkRequest.onerror = () => {
          reject(new Error('Gagal memeriksa ketersediaan username.'));
        };
      });
    },

    /**
     * Authenticate a user
     * @param {string} username 
     * @param {string} password 
     * @returns {Promise<object>} User object
     */
    async loginUser(username, password) {
      const db = await this.init();
      const cleanUsername = username.trim().toLowerCase();
      if (!cleanUsername || !password) {
        throw new Error('Username dan Password tidak boleh kosong.');
      }

      const passwordHash = await this.hashPassword(password);

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['users'], 'readonly');
        const store = transaction.objectStore('users');
        const usernameIndex = store.index('username');
        const request = usernameIndex.get(cleanUsername);

        request.onsuccess = () => {
          const user = request.result;
          if (!user) {
            reject(new Error('Username tidak ditemukan.'));
            return;
          }

          if (user.passwordHash !== passwordHash) {
            reject(new Error('Password salah.'));
            return;
          }

          resolve({
            id: user.id,
            username: user.username,
            createdAt: user.createdAt
          });
        };

        request.onerror = () => {
          reject(new Error('Gagal melakukan proses login.'));
        };
      });
    },

    /**
     * Add a transaction
     * @param {number} userId 
     * @param {string} type 'income' | 'expense'
     * @param {number} amount 
     * @param {string} category 
     * @param {string} date YYYY-MM-DD
     * @param {string} description 
     * @returns {Promise<object>} Transaction object
     */
    async addTransaction(userId, type, amount, category, date, description) {
      const db = await this.init();
      const tx = {
        userId,
        type, // 'income' or 'expense'
        amount: parseFloat(amount),
        category,
        date, // YYYY-MM-DD
        description: description.trim(),
        createdAt: new Date().toISOString()
      };

      if (isNaN(tx.amount) || tx.amount <= 0) {
        throw new Error('Jumlah uang harus lebih besar dari 0.');
      }
      if (!tx.category) {
        throw new Error('Kategori harus dipilih.');
      }
      if (!tx.date) {
        throw new Error('Tanggal harus diisi.');
      }

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['transactions'], 'readwrite');
        const store = transaction.objectStore('transactions');
        const request = store.add(tx);

        request.onsuccess = (event) => {
          tx.id = event.target.result;
          resolve(tx);
        };

        request.onerror = () => {
          reject(new Error('Gagal menyimpan transaksi.'));
        };
      });
    },

    /**
     * Get all transactions for a user
     * @param {number} userId 
     * @returns {Promise<Array>} List of transactions sorted by date descending
     */
    async getTransactions(userId) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['transactions'], 'readonly');
        const store = transaction.objectStore('transactions');
        const userIdIndex = store.index('userId');
        const request = userIdIndex.getAll(userId);

        request.onsuccess = () => {
          const list = request.result;
          // Sort by date desc, then by id desc
          list.sort((a, b) => {
            const dateCompare = b.date.localeCompare(a.date);
            if (dateCompare !== 0) return dateCompare;
            return b.id - a.id;
          });
          resolve(list);
        };

        request.onerror = () => {
          reject(new Error('Gagal mengambil data transaksi.'));
        };
      });
    },

    /**
     * Delete a transaction by ID
     * @param {number} transactionId 
     * @returns {Promise<boolean>}
     */
    async deleteTransaction(transactionId) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['transactions'], 'readwrite');
        const store = transaction.objectStore('transactions');
        const request = store.delete(transactionId);

        request.onsuccess = () => {
          resolve(true);
        };

        request.onerror = () => {
          reject(new Error('Gagal menghapus transaksi.'));
        };
      });
    },

    /**
     * Set a budget/limit for a category
     * @param {number} userId 
     * @param {string} category 
     * @param {number} limitAmount 
     * @returns {Promise<object>} Budget object
     */
    async setBudget(userId, category, limitAmount) {
      const db = await this.init();
      const amount = parseFloat(limitAmount);

      if (isNaN(amount) || amount < 0) {
        throw new Error('Batas nominal tidak valid.');
      }

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['budgets'], 'readwrite');
        const store = transaction.objectStore('budgets');
        const index = store.index('userId_category');
        const getRequest = index.get([userId, category]);

        getRequest.onsuccess = () => {
          const existingBudget = getRequest.result;
          if (existingBudget) {
            existingBudget.limitAmount = amount;
            existingBudget.updatedAt = new Date().toISOString();
            const updateRequest = store.put(existingBudget);
            updateRequest.onsuccess = () => resolve(existingBudget);
            updateRequest.onerror = () => reject(new Error('Gagal memperbarui batas anggaran.'));
          } else {
            const newBudget = {
              userId,
              category,
              limitAmount: amount,
              createdAt: new Date().toISOString()
            };
            const addRequest = store.add(newBudget);
            addRequest.onsuccess = (event) => {
              newBudget.id = event.target.result;
              resolve(newBudget);
            };
            addRequest.onerror = () => reject(new Error('Gagal menyimpan batas anggaran baru.'));
          }
        };

        getRequest.onerror = () => {
          reject(new Error('Gagal memproses batas anggaran.'));
        };
      });
    },

    /**
     * Get all budgets/limits for a user
     * @param {number} userId 
     * @returns {Promise<Array>} List of budgets
     */
    async getBudgets(userId) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['budgets'], 'readonly');
        const store = transaction.objectStore('budgets');
        const index = store.index('userId');
        const request = index.getAll(userId);

        request.onsuccess = () => {
          resolve(request.result);
        };

        request.onerror = () => {
          reject(new Error('Gagal mengambil data anggaran.'));
        };
      });
    },

    /**
     * Delete a budget limit
     * @param {number} budgetId 
     * @returns {Promise<boolean>}
     */
    async deleteBudget(budgetId) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['budgets'], 'readwrite');
        const store = transaction.objectStore('budgets');
        const request = store.delete(budgetId);

        request.onsuccess = () => {
          resolve(true);
        };

        request.onerror = () => {
          reject(new Error('Gagal menghapus batas anggaran.'));
        };
      });
    }
  };

  // Expose to window object
  window.FinanceDB = FinanceDB;
})();
