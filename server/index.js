import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import 'dotenv/config';
import * as db from './db.js';

const app = express();
const port = process.env.PORT || 3001;

// Middlewares
app.use(cors());
app.use(express.json({ limit: '50mb' })); // support large CSV raw content uploads

// Bootstrapping: Ensure at least one active Admin user exists
async function bootstrapAdmin() {
  try {
    const { rows } = await db.query("SELECT COUNT(*) FROM users WHERE role = 'admin' AND status = 'active'");
    const adminCount = parseInt(rows[0].count || rows[0]['COUNT(*)'] || '0');
    if (adminCount === 0) {
      console.log('No active admin found. Creating default admin user...');
      const adminId = crypto.randomUUID();
      await db.query(
        `INSERT INTO users (id, email, auth_user_id, full_name, role, status)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [adminId, 'admin@x360.com', 'admin-auth-id', 'Default Admin', 'admin', 'active']
      );
      console.log('Default admin seeded successfully: admin@x360.com / auth_id: admin-auth-id');
    }
  } catch (err) {
    console.error('Error bootstrapping admin:', err);
  }
}

// Security Middlewares

// 1. Require Authenticated User (supports simulated tokens and real JWT token verification)
async function requireAuth(req, res, next) {
  const authHeader = req.headers['authorization'] || req.headers['x-auth-user-id'];
  if (!authHeader) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  let authUserId = null;

  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const jwtSecret = process.env.SUPABASE_JWT_SECRET || process.env.JWT_SECRET;

    if (jwtSecret) {
      try {
        const decoded = jwt.verify(token, jwtSecret);
        authUserId = decoded.sub || decoded.auth_user_id;
      } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired managed authentication token' });
      }
    } else {
      try {
        const decoded = jwt.decode(token);
        authUserId = decoded ? (decoded.sub || decoded.auth_user_id) : token;
      } catch (err) {
        authUserId = token;
      }
    }
  } else {
    authUserId = authHeader;
  }

  if (!authUserId) {
    return res.status(401).json({ error: 'Invalid authentication claims' });
  }

  try {
    const { rows } = await db.query('SELECT * FROM users WHERE auth_user_id = $1', [authUserId]);
    if (rows.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }

    const user = rows[0];
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'User account is disabled' });
    }

    req.user = user;
    next();
  } catch (err) {
    console.error('Auth check error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}

// 2. Fetch User Access Helper
async function getUserAccess(userId) {
  const businessAccessQuery = 'SELECT business_id, access_level FROM user_business_access WHERE user_id = $1';
  const storeAccessQuery = 'SELECT store_id, access_level FROM user_store_access WHERE user_id = $1';

  const bRes = await db.query(businessAccessQuery, [userId]);
  const sRes = await db.query(storeAccessQuery, [userId]);

  return {
    businesses: bRes.rows,
    stores: sRes.rows
  };
}

// 3. Compile list of accessible Store & Business IDs
async function getAccessibleResources(user) {
  if (user.role === 'admin') {
    const bRes = await db.query('SELECT id FROM businesses');
    const sRes = await db.query('SELECT id FROM stores');
    return {
      businessIds: bRes.rows.map(r => r.id),
      storeIds: sRes.rows.map(r => r.id)
    };
  }

  const access = await getUserAccess(user.id);
  const businessIds = access.businesses.map(b => b.business_id);
  const directStoreIds = access.stores.map(s => s.store_id);

  let storeIds = [...directStoreIds];
  if (businessIds.length > 0) {
    const placeholders = businessIds.map((_, i) => `$${i + 1}`).join(',');
    const storesInBusinesses = await db.query(
      `SELECT id FROM stores WHERE business_id IN (${placeholders})`,
      businessIds
    );
    const expandedStoreIds = storesInBusinesses.rows.map(r => r.id);
    storeIds = Array.from(new Set([...storeIds, ...expandedStoreIds]));
  }

  return {
    businessIds,
    storeIds
  };
}

// 4. Enforce Module Permission Middleware (Section 4.1 Roles & User Modules)
function enforcePermission(moduleName, requiredAction = 'view') {
  return async (req, res, next) => {
    const user = req.user;

    if (user.role === 'admin') {
      return next();
    }

    if (user.role === 'client') {
      if (moduleName !== 'reporting' || requiredAction !== 'view') {
        return res.status(403).json({ error: 'Client role is limited to read-only Reporting only.' });
      }
    }

    if (user.role === 'bookkeeper') {
      if (moduleName === 'settings' || moduleName === 'users') {
        return res.status(403).json({ error: 'Bookkeeper cannot access settings or user management.' });
      }
    }

    try {
      const { rows } = await db.query(
        'SELECT can_view, can_edit FROM user_module_permissions WHERE user_id = $1 AND module_name = $2',
        [user.id, moduleName]
      );

      const perm = rows[0] || { can_view: false, can_edit: false };

      if (requiredAction === 'view' && !perm.can_view) {
        return res.status(403).json({ error: `You do not have permission to view ${moduleName}.` });
      }

      if (requiredAction === 'edit' && !perm.can_edit) {
        return res.status(403).json({ error: `You do not have permission to edit ${moduleName}.` });
      }

      next();
    } catch (err) {
      console.error('Error checking permissions:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}

// --- OPTION VALIDATORS ---
async function validateOption(field_key, label) {
  if (!label) return true; // nullable fields are valid
  const { rows } = await db.query(
    'SELECT 1 FROM custom_field_options WHERE field_key = $1 AND option_label = $2 AND is_active = true',
    [field_key, label]
  );
  return rows.length > 0;
}


// --- API ENDPOINTS ---

// Auth Endpoints (Simulator / Identity mapping)
app.post('/api/auth/login', async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  try {
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = rows[0];
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Account is disabled' });
    }

    await db.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);

    const jwtSecret = process.env.SUPABASE_JWT_SECRET || process.env.JWT_SECRET || 'dev_secret_only';
    const token = jwt.sign(
      { sub: user.auth_user_id, email: user.email, role: user.role, auth_user_id: user.auth_user_id },
      jwtSecret,
      { expiresIn: '24h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        auth_user_id: user.auth_user_id
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  res.json({ user: req.user });
});

// Business Endpoints
app.get('/api/businesses', requireAuth, async (req, res) => {
  try {
    const { businessIds } = await getAccessibleResources(req.user);
    if (businessIds.length === 0) {
      return res.json([]);
    }

    const placeholders = businessIds.map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await db.queryWithUser(
      req.user.id,
      `SELECT * FROM businesses WHERE id IN (${placeholders}) AND is_active = true ORDER BY name ASC`,
      businessIds
    );
    res.json(rows);
  } catch (err) {
    console.error('GET businesses error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/businesses', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: 'Business name is required' });
  }

  try {
    const id = crypto.randomUUID();
    await db.queryWithUser(req.user.id, 'INSERT INTO businesses (id, name) VALUES ($1, $2)', [id, name]);
    res.status(201).json({ id, name });
  } catch (err) {
    console.error('POST businesses error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Store Endpoints
app.get('/api/stores', requireAuth, async (req, res) => {
  const { business_id } = req.query;
  try {
    const { storeIds, businessIds } = await getAccessibleResources(req.user);
    if (storeIds.length === 0) {
      return res.json([]);
    }

    let queryText = 'SELECT * FROM stores WHERE id IN (' + storeIds.map((_, i) => `$${i + 1}`).join(',') + ') AND is_active = true';
    let params = [...storeIds];

    if (business_id) {
      if (!businessIds.includes(business_id)) {
        return res.status(403).json({ error: 'Access denied to this business' });
      }
      queryText += ` AND business_id = $${params.length + 1}`;
      params.push(business_id);
    }

    queryText += ' ORDER BY name ASC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET stores error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/stores', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { name, business_id, platform } = req.body;
  if (!name || !business_id || !platform) {
    return res.status(400).json({ error: 'All fields (name, business_id, platform) are required' });
  }

  if (platform !== 'ebay' && platform !== 'other') {
    return res.status(400).json({ error: "Platform must be 'ebay' or 'other'" });
  }

  try {
    const id = crypto.randomUUID();
    await db.queryWithUser(
      req.user.id,
      'INSERT INTO stores (id, name, business_id, platform) VALUES ($1, $2, $3, $4)',
      [id, name, business_id, platform]
    );
    res.status(201).json({ id, name, business_id, platform });
  } catch (err) {
    console.error('POST stores error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Admin Route: User Management list
app.get('/api/admin/users', requireAuth, enforcePermission('settings', 'view'), async (req, res) => {
  try {
    const { rows: users } = await db.query('SELECT id, email, auth_user_id, full_name, role, status, last_login_at FROM users ORDER BY full_name ASC');

    const detailedUsers = [];
    for (const u of users) {
      const access = await getUserAccess(u.id);
      const { rows: modulePerms } = await db.query('SELECT module_name, can_view, can_edit FROM user_module_permissions WHERE user_id = $1', [u.id]);
      detailedUsers.push({
        ...u,
        access,
        permissions: modulePerms
      });
    }

    res.json(detailedUsers);
  } catch (err) {
    console.error('GET admin users error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Admin Route: Create User
app.post('/api/admin/users', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { email, auth_user_id, full_name, role, status, access, permissions } = req.body;
  if (!email || !auth_user_id || !full_name || !role) {
    return res.status(400).json({ error: 'Missing required user fields' });
  }

  try {
    const userId = crypto.randomUUID();

    await db.query(
      'INSERT INTO users (id, email, auth_user_id, full_name, role, status) VALUES ($1, $2, $3, $4, $5, $6)',
      [userId, email, auth_user_id, full_name, role, status || 'active']
    );

    if (access) {
      if (access.businesses) {
        for (const b of access.businesses) {
          await db.query(
            'INSERT INTO user_business_access (id, user_id, business_id, access_level) VALUES ($1, $2, $3, $4)',
            [crypto.randomUUID(), userId, b.business_id, b.access_level]
          );
        }
      }
      if (access.stores) {
        for (const s of access.stores) {
          await db.query(
            'INSERT INTO user_store_access (id, user_id, store_id, access_level) VALUES ($1, $2, $3, $4)',
            [crypto.randomUUID(), userId, s.store_id, s.access_level]
          );
        }
      }
    }

    const modules = ['market_orders', 'supplier_orders', 'order_matching', 'transactions', 'expense', 'income', 'import_center', 'reporting', 'settings'];
    for (const m of modules) {
      const p = permissions ? permissions.find(x => x.module_name === m) : null;
      const canView = p ? !!p.can_view : (role === 'admin' || role === 'bookkeeper' || (role === 'client' && m === 'reporting'));
      const canEdit = p ? !!p.can_edit : (role === 'admin' || (role === 'bookkeeper' && m !== 'settings'));

      await db.query(
        'INSERT INTO user_module_permissions (id, user_id, module_name, can_view, can_edit) VALUES ($1, $2, $3, $4, $5)',
        [crypto.randomUUID(), userId, m, canView, canEdit]
      );
    }

    res.status(201).json({ id: userId, email, full_name, role, status });
  } catch (err) {
    console.error('POST admin users error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// Admin Route: Edit User Details and permissions
app.put('/api/admin/users/:id', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { id } = req.params;
  const { full_name, role, status, access, permissions } = req.body;

  try {
    await db.query(
      'UPDATE users SET full_name = $1, role = $2, status = $3 WHERE id = $4',
      [full_name, role, status, id]
    );

    if (access) {
      await db.query('DELETE FROM user_business_access WHERE user_id = $1', [id]);
      await db.query('DELETE FROM user_store_access WHERE user_id = $1', [id]);

      if (access.businesses) {
        for (const b of access.businesses) {
          await db.query(
            'INSERT INTO user_business_access (id, user_id, business_id, access_level) VALUES ($1, $2, $3, $4)',
            [crypto.randomUUID(), id, b.business_id, b.access_level]
          );
        }
      }

      if (access.stores) {
        for (const s of access.stores) {
          await db.query(
            'INSERT INTO user_store_access (id, user_id, store_id, access_level) VALUES ($1, $2, $3, $4)',
            [crypto.randomUUID(), id, s.store_id, s.access_level]
          );
        }
      }
    }

    if (permissions) {
      for (const p of permissions) {
        await db.query(
          `INSERT INTO user_module_permissions (id, user_id, module_name, can_view, can_edit)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id, module_name) DO UPDATE
           SET can_view = EXCLUDED.can_view, can_edit = EXCLUDED.can_edit`,
          [crypto.randomUUID(), id, p.module_name, !!p.can_view, !!p.can_edit]
        );
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('PUT admin users error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.delete('/api/admin/users/:id', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM users WHERE id = $1', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE admin user error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// Custom Field Options Endpoints
app.get('/api/custom-field-options', requireAuth, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM custom_field_options ORDER BY field_key ASC, sort_order ASC, option_label ASC');
    res.json(rows);
  } catch (err) {
    console.error('GET custom field options error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/custom-field-options', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { field_key, option_label, excludes_from_calculations, is_active, sort_order } = req.body;
  if (!field_key || !option_label) {
    return res.status(400).json({ error: 'field_key and option_label are required' });
  }

  try {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO custom_field_options (id, field_key, option_label, excludes_from_calculations, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, field_key, option_label, !!excludes_from_calculations, is_active !== false, sort_order || 0]
    );
    res.status(201).json({ id, field_key, option_label, excludes_from_calculations, is_active, sort_order });
  } catch (err) {
    console.error('POST custom field options error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.put('/api/custom-field-options/:id', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { id } = req.params;
  const { option_label, excludes_from_calculations, is_active, sort_order } = req.body;

  try {
    await db.query(
      `UPDATE custom_field_options
       SET option_label = $1, excludes_from_calculations = $2, is_active = $3, sort_order = $4
       WHERE id = $5`,
      [option_label, !!excludes_from_calculations, is_active !== false, sort_order || 0, id]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('PUT custom field options error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.delete('/api/custom-field-options/:id', requireAuth, enforcePermission('settings', 'edit'), async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM custom_field_options WHERE id = $1', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE custom field option error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// =========================================================
// MODULE 2: MARKET ORDERS API ENDPOINTS
// =========================================================

app.get('/api/market-orders', requireAuth, enforcePermission('market_orders', 'view'), async (req, res) => {
  const { store_id, start_date, end_date, order_status, dispute_status, order_tracker, va_team, review_status } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    let queryText = 'SELECT * FROM market_orders WHERE store_id IN (' + targetStoreIds.map((_, i) => `$${i + 1}`).join(',') + ')';
    const params = [...targetStoreIds];

    if (start_date) {
      queryText += ` AND order_date >= $${params.length + 1}`;
      params.push(start_date);
    }
    if (end_date) {
      queryText += ` AND order_date <= $${params.length + 1}`;
      params.push(end_date);
    }
    if (order_status) {
      queryText += ` AND order_status = $${params.length + 1}`;
      params.push(order_status);
    }
    if (dispute_status) {
      queryText += ` AND dispute_status = $${params.length + 1}`;
      params.push(dispute_status);
    }
    if (order_tracker) {
      queryText += ` AND order_tracker = $${params.length + 1}`;
      params.push(order_tracker);
    }
    if (va_team) {
      queryText += ` AND va_team = $${params.length + 1}`;
      params.push(va_team);
    }
    if (review_status) {
      queryText += ` AND review_status = $${params.length + 1}`;
      params.push(review_status);
    }

    queryText += ' ORDER BY order_date DESC, created_at DESC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET market orders error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/market-orders', requireAuth, enforcePermission('market_orders', 'edit'), async (req, res) => {
  const { store_id, market_order_id, order_date, item_title, buyer_name, buyer_state, gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings, item_note_raw, shipped_date, dispute_status, order_tracker, va_team, review_status, dispute_reason, comments, order_notes } = req.body;
  if (!store_id || !market_order_id || !order_date) {
    return res.status(400).json({ error: 'store_id, market_order_id, and order_date are required' });
  }

  // Validate custom options
  if (
    !(await validateOption('dispute_status', dispute_status)) ||
    !(await validateOption('order_tracker', order_tracker)) ||
    !(await validateOption('va_team', va_team)) ||
    !(await validateOption('review_status', review_status)) ||
    !(await validateOption('dispute_reason', dispute_reason))
  ) {
    return res.status(400).json({ error: 'Invalid custom field option label' });
  }

  try {
    const id = crypto.randomUUID();
    await db.queryWithUser(
      req.user.id,
      `INSERT INTO market_orders (id, store_id, market_order_id, order_date, item_title, buyer_name, buyer_state, gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings, item_note_raw, shipped_date, dispute_status, order_tracker, va_team, review_status, dispute_reason, comments, order_notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
      [
        id, store_id, market_order_id, order_date, item_title, buyer_name, buyer_state,
        gross_amount || 0, platform_fee || 0, ads_fee || 0, shipping_fee_cost || 0, total_expense || 0,
        refund_amount || 0, net_earnings || 0, item_note_raw, shipped_date,
        dispute_status, order_tracker, va_team, review_status, dispute_reason, comments, order_notes
      ]
    );

    // Trigger Order Matching Rebuild Trigger 1
    await rebuildMatchesForMarketOrder(id);

    res.status(201).json({ id, market_order_id });
  } catch (err) {
    console.error('POST market order error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.put('/api/market-orders/:id', requireAuth, enforcePermission('market_orders', 'edit'), async (req, res) => {
  const { id } = req.params;
  const { dispute_status, order_tracker, va_team, review_status, dispute_reason, comments, order_notes } = req.body;

  if (
    !(await validateOption('dispute_status', dispute_status)) ||
    !(await validateOption('order_tracker', order_tracker)) ||
    !(await validateOption('va_team', va_team)) ||
    !(await validateOption('review_status', review_status)) ||
    !(await validateOption('dispute_reason', dispute_reason))
  ) {
    return res.status(400).json({ error: 'Invalid custom field option label' });
  }

  try {
    await db.queryWithUser(
      req.user.id,
      `UPDATE market_orders
       SET dispute_status = $1, order_tracker = $2, va_team = $3, review_status = $4, dispute_reason = $5, comments = $6, order_notes = $7
       WHERE id = $8`,
      [dispute_status, order_tracker, va_team, review_status, dispute_reason, comments, order_notes, id]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('PUT market order error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.delete('/api/market-orders/:id', requireAuth, enforcePermission('market_orders', 'edit'), async (req, res) => {
  const { id } = req.params;
  try {
    // Delete matches first
    await db.queryWithUser(req.user.id, 'DELETE FROM order_matches WHERE market_order_id = $1', [id]);
    await db.queryWithUser(req.user.id, 'DELETE FROM market_orders WHERE id = $1', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE market order error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// =========================================================
// MODULE 3: SUPPLIER ORDERS API ENDPOINTS
// =========================================================

app.get('/api/supplier-orders', requireAuth, enforcePermission('supplier_orders', 'view'), async (req, res) => {
  const { store_id, source_vendor, start_date, end_date, dispute_status, order_tracker, va_team, review_status } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    let queryText = 'SELECT * FROM supplier_orders WHERE store_id IN (' + targetStoreIds.map((_, i) => `$${i + 1}`).join(',') + ')';
    const params = [...targetStoreIds];

    if (source_vendor) {
      queryText += ` AND source_vendor = $${params.length + 1}`;
      params.push(source_vendor);
    }
    if (start_date) {
      queryText += ` AND supplier_order_date >= $${params.length + 1}`;
      params.push(start_date);
    }
    if (end_date) {
      queryText += ` AND supplier_order_date <= $${params.length + 1}`;
      params.push(end_date);
    }
    if (dispute_status) {
      queryText += ` AND dispute_status = $${params.length + 1}`;
      params.push(dispute_status);
    }
    if (order_tracker) {
      queryText += ` AND order_tracker = $${params.length + 1}`;
      params.push(order_tracker);
    }
    if (va_team) {
      queryText += ` AND va_team = $${params.length + 1}`;
      params.push(va_team);
    }
    if (review_status) {
      queryText += ` AND review_status = $${params.length + 1}`;
      params.push(review_status);
    }

    queryText += ' ORDER BY supplier_order_date DESC, created_at DESC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET supplier orders error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/supplier-orders', requireAuth, enforcePermission('supplier_orders', 'edit'), async (req, res) => {
  const { store_id, source_vendor, supplier_store_name, supplier_order_id, match_key, supplier_order_date, supplier_order_status, item_title, order_qty, unit_price, shipping_cost, price_adjustment, discount_total, other_total, tax_total, supplier_order_total, payment_method, tracking_number, tracking_carrier, buyer_name, ship_state, supplier_refund_status, refunded_amount, date_refunded, supplier_notes, dispute_status, order_tracker, va_team, review_status, dispute_reason, comments } = req.body;
  if (!store_id || !source_vendor || !supplier_order_id || !supplier_order_date || supplier_order_total === undefined) {
    return res.status(400).json({ error: 'store_id, source_vendor, supplier_order_id, supplier_order_date, and supplier_order_total are required' });
  }

  if (
    !(await validateOption('dispute_status', dispute_status)) ||
    !(await validateOption('order_tracker', order_tracker)) ||
    !(await validateOption('va_team', va_team)) ||
    !(await validateOption('review_status', review_status)) ||
    !(await validateOption('dispute_reason', dispute_reason))
  ) {
    return res.status(400).json({ error: 'Invalid custom field option label' });
  }

  try {
    const id = crypto.randomUUID();
    await db.queryWithUser(
      req.user.id,
      `INSERT INTO supplier_orders (id, store_id, source_vendor, supplier_store_name, supplier_order_id, match_key, supplier_order_date, supplier_order_status, item_title, order_qty, unit_price, shipping_cost, price_adjustment, discount_total, other_total, tax_total, supplier_order_total, payment_method, tracking_number, tracking_carrier, buyer_name, ship_state, supplier_refund_status, refunded_amount, date_refunded, supplier_notes, dispute_status, order_tracker, va_team, review_status, dispute_reason, comments)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32)`,
      [
        id, store_id, source_vendor, supplier_store_name, supplier_order_id, match_key, supplier_order_date, supplier_order_status, item_title,
        order_qty || 1, unit_price || 0, shipping_cost || 0, price_adjustment || 0, discount_total || 0, other_total || 0, tax_total || 0,
        supplier_order_total, payment_method, tracking_number, tracking_carrier, buyer_name, ship_state, supplier_refund_status,
        refunded_amount || 0, date_refunded, supplier_notes, dispute_status, order_tracker, va_team, review_status, dispute_reason, comments
      ]
    );

    // Trigger Order Matching Rebuild Trigger 2
    await rebuildMatchesForSupplierOrder(id);

    res.status(201).json({ id, supplier_order_id });
  } catch (err) {
    console.error('POST supplier order error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.put('/api/supplier-orders/:id', requireAuth, enforcePermission('supplier_orders', 'edit'), async (req, res) => {
  const { id } = req.params;
  const { dispute_status, order_tracker, va_team, review_status, dispute_reason, comments } = req.body;

  if (
    !(await validateOption('dispute_status', dispute_status)) ||
    !(await validateOption('order_tracker', order_tracker)) ||
    !(await validateOption('va_team', va_team)) ||
    !(await validateOption('review_status', review_status)) ||
    !(await validateOption('dispute_reason', dispute_reason))
  ) {
    return res.status(400).json({ error: 'Invalid custom field option label' });
  }

  try {
    await db.queryWithUser(
      req.user.id,
      `UPDATE supplier_orders
       SET dispute_status = $1, order_tracker = $2, va_team = $3, review_status = $4, dispute_reason = $5, comments = $6
       WHERE id = $7`,
      [dispute_status, order_tracker, va_team, review_status, dispute_reason, comments, id]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('PUT supplier order error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

app.delete('/api/supplier-orders/:id', requireAuth, enforcePermission('supplier_orders', 'edit'), async (req, res) => {
  const { id } = req.params;
  try {
    await db.queryWithUser(req.user.id, 'DELETE FROM order_matches WHERE supplier_order_id = $1', [id]);
    await db.queryWithUser(req.user.id, 'DELETE FROM supplier_orders WHERE id = $1', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE supplier order error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// =========================================================
// MODULE 4: ORDER MATCHING PARSING & REBUILD ENGINE
// =========================================================

// Parsing rule helper: Splits raw notes on comma or semicolon and trims whitespace
function parseMatchKeys(itemNoteRaw) {
  if (!itemNoteRaw) return [];
  const tokens = itemNoteRaw.split(/[,;]+/).map(t => t.trim()).filter(Boolean);
  return tokens;
}

// Check if token resembles a valid ID format
function isValidMatchKeyFormat(token) {
  if (!token) return false;
  // Let's verify it contains at least some alphanumeric characters and is not purely special characters
  return /^[a-zA-Z0-9\-_]+$/.test(token) && token.length >= 3;
}

// Trigger 1 — a Market Order is created or updated
async function rebuildMatchesForMarketOrder(marketOrderId) {
  // Fetch market order details
  const { rows: mOrders } = await db.query('SELECT * FROM market_orders WHERE id = $1', [marketOrderId]);
  if (mOrders.length === 0) return;
  const mOrder = mOrders[0];

  // 1. Delete existing system-sourced order matches for this market order
  await db.query("DELETE FROM order_matches WHERE market_order_id = $1 AND source = 'system'", [marketOrderId]);

  // 2. Parse raw item note
  const tokens = parseMatchKeys(mOrder.item_note_raw);

  for (const token of tokens) {
    if (!isValidMatchKeyFormat(token)) {
      // Create error_parse row
      await db.query(
        `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
         VALUES ($1, $2, $3, NULL, NULL, 'error_parse', 'system')`,
        [crypto.randomUUID(), marketOrderId, token]
      );
      continue;
    }

    // 3. Find matching supplier order (within same store)
    const { rows: sOrders } = await db.query(
      'SELECT * FROM supplier_orders WHERE store_id = $1 AND match_key = $2',
      [mOrder.store_id, token]
    );

    if (sOrders.length > 0) {
      const sOrder = sOrders[0];

      // Check if this supplier order is already claimed by another system-sourced match
      const { rows: existingClaims } = await db.query(
        "SELECT * FROM order_matches WHERE supplier_order_id = $1 AND match_status = 'matched'",
        [sOrder.id]
      );

      if (existingClaims.length > 0) {
        // This is a duplicate claim - write unmatched_market
        await db.query(
          `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
           VALUES ($1, $2, $3, NULL, $4, 'unmatched_market', 'system')`,
          [crypto.randomUUID(), marketOrderId, token, sOrder.match_key]
        );
      } else {
        // Successfully match
        await db.query(
          `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
           VALUES ($1, $2, $3, $4, $5, 'matched', 'system')`,
          [crypto.randomUUID(), marketOrderId, token, sOrder.id, sOrder.match_key]
        );
      }
    } else {
      // No supplier order found - unmatched_market
      await db.query(
        `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
         VALUES ($1, $2, $3, NULL, NULL, 'unmatched_market', 'system')`,
        [crypto.randomUUID(), marketOrderId, token]
      );
    }
  }
}

// Trigger 2 — a Supplier Order is created or updated
async function rebuildMatchesForSupplierOrder(supplierOrderId) {
  const { rows: sOrders } = await db.query('SELECT * FROM supplier_orders WHERE id = $1', [supplierOrderId]);
  if (sOrders.length === 0) return;
  const sOrder = sOrders[0];

  // 1. Delete existing system-sourced order matches for this supplier order
  await db.query("DELETE FROM order_matches WHERE supplier_order_id = $1 AND source = 'system'", [supplierOrderId]);

  // 2. Check if any existing unmatched_market rows claim this supplier match key (within same store)
  const { rows: unclaimedMatches } = await db.query(
    `SELECT om.* FROM order_matches om
     JOIN market_orders mo ON om.market_order_id = mo.id
     WHERE mo.store_id = $1 AND om.parsed_match_key = $2 AND om.match_status = 'unmatched_market' AND om.source = 'system'`,
    [sOrder.store_id, sOrder.match_key]
  );

  if (unclaimedMatches.length > 0) {
    // Claim the first unmatched market match
    const targetMatch = unclaimedMatches[0];
    await db.query(
      `UPDATE order_matches
       SET supplier_order_id = $1, supplier_match_key = $2, match_status = 'matched'
       WHERE id = $3`,
      [sOrder.id, sOrder.match_key, targetMatch.id]
    );
  } else {
    // Write unmatched_supplier
    await db.query(
      `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
       VALUES ($1, NULL, NULL, $2, $3, 'unmatched_supplier', 'system')`,
      [crypto.randomUUID(), sOrder.id, sOrder.match_key]
    );
  }
}

// Order Matches List API
app.get('/api/order-matches', requireAuth, enforcePermission('order_matching', 'view'), async (req, res) => {
  const { store_id, match_status } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    // Query order matches
    // Since matches can have null store_id on either side, we pull details from joint tables
    let queryText = `
      SELECT om.*,
             mo.order_date as market_order_date, mo.market_order_id as market_order_ref_id, mo.item_title as market_item_title, mo.buyer_name as market_buyer_name, mo.buyer_state as market_buyer_state, mo.gross_amount as market_gross_amount,
             so.supplier_order_date, so.source_vendor, so.supplier_order_id as supplier_order_ref_id, so.item_title as supplier_item_title, so.buyer_name as supplier_buyer_name, so.ship_state as supplier_ship_state, so.total_cost as supplier_total_cost
      FROM order_matches om
      LEFT JOIN market_orders mo ON om.market_order_id = mo.id
      LEFT JOIN supplier_orders so ON om.supplier_order_id = so.id
      WHERE (mo.store_id IN (${targetStoreIds.map((_, i) => `$${i + 1}`).join(',')}) OR so.store_id IN (${targetStoreIds.map((_, i) => `$${i + 1}`).join(',')}))
    `;
    const params = [...targetStoreIds];

    if (match_status) {
      queryText += ` AND om.match_status = $${params.length + 1}`;
      params.push(match_status);
    }

    queryText += ' ORDER BY om.created_at DESC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET order matches error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update/Link Order Match API
app.put('/api/order-matches/:id', requireAuth, enforcePermission('order_matching', 'edit'), async (req, res) => {
  const { id } = req.params;
  const { parsed_match_key, market_order_id, supplier_order_id } = req.body;

  try {
    const { rows } = await db.query('SELECT * FROM order_matches WHERE id = $1', [id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Match record not found' });
    }

    const match = rows[0];

    if (match.match_status === 'error_parse' && parsed_match_key) {
      // Inline edit parsed_match_key
      // Check if it matches any supplier_orders match_key
      const { rows: suppliers } = await db.query('SELECT * FROM supplier_orders WHERE match_key = $1', [parsed_match_key]);
      if (suppliers.length > 0) {
        await db.query(
          `UPDATE order_matches
           SET parsed_match_key = $1, supplier_order_id = $2, supplier_match_key = $3, match_status = 'matched', source = 'manual'
           WHERE id = $4`,
          [parsed_match_key, suppliers[0].id, suppliers[0].match_key, id]
        );
      } else {
        await db.query(
          `UPDATE order_matches
           SET parsed_match_key = $1, match_status = 'unmatched_market', source = 'manual'
           WHERE id = $2`,
          [parsed_match_key, id]
        );
      }
    } else if (market_order_id && supplier_order_id) {
      // Fills link manual
      const { rows: suppliers } = await db.query('SELECT * FROM supplier_orders WHERE id = $1', [supplier_order_id]);
      if (suppliers.length === 0) {
        return res.status(404).json({ error: 'Supplier order not found' });
      }
      const sOrder = suppliers[0];

      await db.query(
        `UPDATE order_matches
         SET market_order_id = $1, supplier_order_id = $2, supplier_match_key = $3, match_status = 'matched', source = 'manual'
         WHERE id = $4`,
        [market_order_id, supplier_order_id, sOrder.match_key, id]
      );
    } else if (supplier_order_id) {
      // Link supplier order to an unmatched_market row
      const { rows: suppliers } = await db.query('SELECT * FROM supplier_orders WHERE id = $1', [supplier_order_id]);
      if (suppliers.length === 0) {
        return res.status(404).json({ error: 'Supplier order not found' });
      }
      const sOrder = suppliers[0];

      await db.query(
        `UPDATE order_matches
         SET supplier_order_id = $1, supplier_match_key = $2, match_status = 'matched', source = 'manual'
         WHERE id = $3`,
        [supplier_order_id, sOrder.match_key, id]
      );
    } else if (market_order_id) {
      // Link market order to an unmatched_supplier row
      await db.query(
        `UPDATE order_matches
         SET market_order_id = $1, match_status = 'matched', source = 'manual'
         WHERE id = $2`,
        [market_order_id, id]
      );
    }

    res.json({ success: true });
  } catch (err) {
    console.error('PUT order match error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Remove Link manual match row
app.post('/api/order-matches/remove-link/:id', requireAuth, enforcePermission('order_matching', 'edit'), async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await db.query('SELECT * FROM order_matches WHERE id = $1', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Match row not found' });

    const match = rows[0];
    if (match.source !== 'manual') {
      return res.status(400).json({ error: 'Only manually linked rows can have links removed.' });
    }

    // Split back into unmatched rows
    await db.query('DELETE FROM order_matches WHERE id = $1', [id]);

    if (match.market_order_id) {
      await db.query(
        `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
         VALUES ($1, $2, $3, NULL, NULL, 'unmatched_market', 'system')`,
        [crypto.randomUUID(), match.market_order_id, match.parsed_match_key]
      );
    }

    if (match.supplier_order_id) {
      await db.query(
        `INSERT INTO order_matches (id, market_order_id, parsed_match_key, supplier_order_id, supplier_match_key, match_status, source)
         VALUES ($1, NULL, NULL, $2, $3, 'unmatched_supplier', 'system')`,
        [crypto.randomUUID(), match.supplier_order_id, match.supplier_match_key]
      );
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Remove link match error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Reset to System (Trigger 3)
app.post('/api/order-matches/reset/:id', requireAuth, enforcePermission('order_matching', 'edit'), async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await db.query('SELECT * FROM order_matches WHERE id = $1', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Match row not found' });
    const match = rows[0];

    // Delete manual match row
    await db.query('DELETE FROM order_matches WHERE id = $1', [id]);

    // Rebuild system-sourced matches
    if (match.market_order_id) {
      await rebuildMatchesForMarketOrder(match.market_order_id);
    }
    if (match.supplier_order_id) {
      await rebuildMatchesForSupplierOrder(match.supplier_order_id);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Reset match error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Trigger 4: "Re-map" or "Re-map All"
app.post('/api/order-matches/remap-all', requireAuth, enforcePermission('order_matching', 'edit'), async (req, res) => {
  try {
    // Delete all system rows
    await db.query("DELETE FROM order_matches WHERE source = 'system'");

    // Rebuild Trigger 1 for every market order
    const { rows: marketOrders } = await db.query('SELECT id FROM market_orders');
    for (const mo of marketOrders) {
      await rebuildMatchesForMarketOrder(mo.id);
    }

    // Rebuild Trigger 2 for every supplier order that doesn't have system-match yet
    const { rows: supplierOrders } = await db.query('SELECT id FROM supplier_orders');
    for (const so of supplierOrders) {
      const { rows: existing } = await db.query('SELECT 1 FROM order_matches WHERE supplier_order_id = $1', [so.id]);
      if (existing.length === 0) {
        await rebuildMatchesForSupplierOrder(so.id);
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Re-map all error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// =========================================================
// MODULE 5: TRANSACTIONS API ENDPOINTS
// =========================================================

app.get('/api/transactions', requireAuth, enforcePermission('transactions', 'view'), async (req, res) => {
  const { store_id, start_date, end_date, transaction_type, payout_batch_id, search_order_id } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    let queryText = 'SELECT * FROM transactions WHERE store_id IN (' + targetStoreIds.map((_, i) => `$${i + 1}`).join(',') + ')';
    const params = [...targetStoreIds];

    if (start_date) {
      queryText += ` AND transaction_date >= $${params.length + 1}`;
      params.push(start_date);
    }
    if (end_date) {
      queryText += ` AND transaction_date <= $${params.length + 1}`;
      params.push(end_date);
    }
    if (transaction_type) {
      queryText += ` AND transaction_type = $${params.length + 1}`;
      params.push(transaction_type);
    }
    if (payout_batch_id) {
      queryText += ` AND payout_batch_id = $${params.length + 1}`;
      params.push(payout_batch_id);
    }
    if (search_order_id) {
      queryText += ` AND market_order_id LIKE $${params.length + 1}`;
      params.push(`%${search_order_id}%`);
    }

    queryText += ' ORDER BY transaction_date DESC, created_at DESC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET transactions error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/transactions/payouts', requireAuth, enforcePermission('transactions', 'view'), async (req, res) => {
  const { store_id } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    const { rows } = await db.queryWithUser(
      req.user.id,
      `SELECT payout_batch_id, payout_date, payout_status, COUNT(*) as tx_count, SUM(net_amount) as total_payout_amount
       FROM transactions
       WHERE store_id IN (${targetStoreIds.map((_, i) => `$${i + 1}`).join(',')}) AND payout_batch_id IS NOT NULL AND payout_batch_id != ''
       GROUP BY payout_batch_id, payout_date, payout_status
       ORDER BY payout_date DESC NULLS LAST`,
      targetStoreIds
    );
    res.json(rows);
  } catch (err) {
    console.error('GET payout groups error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// =========================================================
// MODULE 6: EXPENSE API ENDPOINTS
// =========================================================

app.get('/api/expenses', requireAuth, enforcePermission('expense', 'view'), async (req, res) => {
  const { store_id, start_date, end_date, va_team, linked } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    let queryText = 'SELECT * FROM expenses WHERE store_id IN (' + targetStoreIds.map((_, i) => `$${i + 1}`).join(',') + ')';
    const params = [...targetStoreIds];

    if (start_date) {
      queryText += ` AND expense_date >= $${params.length + 1}`;
      params.push(start_date);
    }
    if (end_date) {
      queryText += ` AND expense_date <= $${params.length + 1}`;
      params.push(end_date);
    }
    if (va_team) {
      queryText += ` AND va_team = $${params.length + 1}`;
      params.push(va_team);
    }
    if (linked === 'linked') {
      queryText += ` AND (linked_order_id IS NOT NULL OR linked_supplier_order_id IS NOT NULL)`;
    } else if (linked === 'unlinked') {
      queryText += ` AND linked_order_id IS NULL AND linked_supplier_order_id IS NULL`;
    }

    queryText += ' ORDER BY expense_date DESC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET expenses error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/expenses', requireAuth, enforcePermission('expense', 'edit'), async (req, res) => {
  const { store_id, invoice_id, vendor_name, invoice_url, expense_date, amount, description, linked_order_id, linked_supplier_order_id, va_team } = req.body;
  if (!invoice_id || !vendor_name || !expense_date || amount === undefined || !description) {
    return res.status(400).json({ error: 'invoice_id, vendor_name, expense_date, amount, and description are required' });
  }

  // Auto-set store_id if linked
  let finalStoreId = store_id;
  if (linked_order_id) {
    const { rows } = await db.query('SELECT store_id FROM market_orders WHERE id = $1', [linked_order_id]);
    if (rows.length > 0) finalStoreId = rows[0].store_id;
  } else if (linked_supplier_order_id) {
    const { rows } = await db.query('SELECT store_id FROM supplier_orders WHERE id = $1', [linked_supplier_order_id]);
    if (rows.length > 0) finalStoreId = rows[0].store_id;
  }

  if (!finalStoreId) {
    return res.status(400).json({ error: 'store_id is required' });
  }

  try {
    const id = crypto.randomUUID();
    await db.queryWithUser(
      req.user.id,
      `INSERT INTO expenses (id, store_id, invoice_id, vendor_name, invoice_url, expense_date, amount, description, linked_order_id, linked_supplier_order_id, va_team, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, finalStoreId, invoice_id, vendor_name, invoice_url, expense_date, amount, description, linked_order_id, linked_supplier_order_id, va_team, req.user.id]
    );
    res.status(201).json({ id, invoice_id });
  } catch (err) {
    console.error('POST expense error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});


// =========================================================
// MODULE 7: INCOME API ENDPOINTS
// =========================================================

app.get('/api/income', requireAuth, enforcePermission('income', 'view'), async (req, res) => {
  const { store_id, start_date, end_date, va_team, linked } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    let queryText = 'SELECT * FROM income WHERE store_id IN (' + targetStoreIds.map((_, i) => `$${i + 1}`).join(',') + ')';
    const params = [...targetStoreIds];

    if (start_date) {
      queryText += ` AND income_date >= $${params.length + 1}`;
      params.push(start_date);
    }
    if (end_date) {
      queryText += ` AND income_date <= $${params.length + 1}`;
      params.push(end_date);
    }
    if (va_team) {
      queryText += ` AND va_team = $${params.length + 1}`;
      params.push(va_team);
    }
    if (linked === 'linked') {
      queryText += ` AND (linked_order_id IS NOT NULL OR linked_supplier_order_id IS NOT NULL)`;
    } else if (linked === 'unlinked') {
      queryText += ` AND linked_order_id IS NULL AND linked_supplier_order_id IS NULL`;
    }

    queryText += ' ORDER BY income_date DESC';
    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('GET income error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/income', requireAuth, enforcePermission('income', 'edit'), async (req, res) => {
  const { store_id, reference_id, source_name, invoice_url, income_date, amount, description, linked_order_id, linked_supplier_order_id, va_team } = req.body;
  if (!reference_id || !source_name || !income_date || amount === undefined || !description) {
    return res.status(400).json({ error: 'reference_id, source_name, income_date, amount, and description are required' });
  }

  // Auto-set store_id if linked
  let finalStoreId = store_id;
  if (linked_order_id) {
    const { rows } = await db.query('SELECT store_id FROM market_orders WHERE id = $1', [linked_order_id]);
    if (rows.length > 0) finalStoreId = rows[0].store_id;
  } else if (linked_supplier_order_id) {
    const { rows } = await db.query('SELECT store_id FROM supplier_orders WHERE id = $1', [linked_supplier_order_id]);
    if (rows.length > 0) finalStoreId = rows[0].store_id;
  }

  if (!finalStoreId) {
    return res.status(400).json({ error: 'store_id is required' });
  }

  try {
    const id = crypto.randomUUID();
    await db.queryWithUser(
      req.user.id,
      `INSERT INTO income (id, store_id, reference_id, source_name, invoice_url, income_date, amount, description, linked_order_id, linked_supplier_order_id, va_team, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, finalStoreId, reference_id, source_name, invoice_url, income_date, amount, description, linked_order_id, linked_supplier_order_id, va_team, req.user.id]
    );
    res.status(201).json({ id, reference_id });
  } catch (err) {
    console.error('POST income error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});


// =========================================================
// MODULE 8: IMPORT CENTER API ENGINE
// =========================================================

app.get('/api/import-center/logs', requireAuth, enforcePermission('import_center', 'view'), async (req, res) => {
  const { store_id } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    const { rows } = await db.queryWithUser(
      req.user.id,
      `SELECT il.*, s.name as store_name
       FROM import_logs il
       JOIN stores s ON il.store_id = s.id
       WHERE il.store_id IN (${targetStoreIds.map((_, i) => `$${i + 1}`).join(',')})
       ORDER BY il.started_at DESC`,
      targetStoreIds
    );
    res.json(rows);
  } catch (err) {
    console.error('GET import logs error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/import-center/logs/:id/rows', requireAuth, enforcePermission('import_center', 'view'), async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await db.queryWithUser(
      req.user.id,
      'SELECT * FROM import_log_rows WHERE import_log_id = $1 ORDER BY row_number ASC',
      [id]
    );
    res.json(rows);
  } catch (err) {
    console.error('GET import log rows error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Import Engine Endpoint
app.post('/api/import-center/import', requireAuth, enforcePermission('import_center', 'edit'), async (req, res) => {
  const { store_id, import_type, market_order_source, file_name, file_content, mapping, rows_data } = req.body;
  if (!store_id || !import_type || !file_name || !file_content || !rows_data) {
    return res.status(400).json({ error: 'All fields (store_id, import_type, file_name, file_content, rows_data) are required' });
  }

  // Calculate file hash
  const fileHash = crypto.createHash('md5').update(file_content).digest('hex');

  try {
    // 1. Check for duplicate upload
    const { rows: duplicateCheck } = await db.query(
      'SELECT * FROM import_logs WHERE store_id = $1 AND import_type = $2 AND file_hash = $3',
      [store_id, import_type, fileHash]
    );

    if (duplicateCheck.length > 0) {
      return res.status(400).json({
        error: `This file has already been imported for this store (Log ID: ${duplicateCheck[0].id})`
      });
    }

    // Get store platform
    const { rows: storeRows } = await db.query('SELECT platform FROM stores WHERE id = $1', [store_id]);
    const platform = storeRows[0]?.platform || 'other';

    const logId = crypto.randomUUID();
    let successCount = 0;
    let failedCount = 0;
    let skippedCount = 0;

    // Create main import log record (processing status)
    await db.queryWithUser(
      req.user.id,
      `INSERT INTO import_logs (id, store_id, import_type, market_order_source, platform, file_name, file_hash, status, uploaded_by_user_id, started_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'processing', $8, CURRENT_TIMESTAMP)`,
      [logId, store_id, import_type, market_order_source, platform, file_name, fileHash, req.user.id]
    );

    // Save full original file content
    await db.query(
      'INSERT INTO raw_imports (id, import_log_id, file_content) VALUES ($1, $2, $3)',
      [crypto.randomUUID(), logId, file_content]
    );

    // 2. Process rows independently
    for (let idx = 0; index < rows_data.length; idx++) {
      const row = rows_data[idx];
      const rowNum = idx + 1;

      try {
        let resultId = null;

        if (import_type === 'market_orders') {
          // Process market orders
          const market_order_id = row[mapping.market_order_id];
          const order_date = row[mapping.order_date];

          if (!market_order_id || !order_date) {
            throw new Error(`Missing required fields: market_order_id or order_date`);
          }

          if (market_order_source === 'earnings') {
            const gross_amount = parseFloat(row[mapping.gross_amount]) || 0;
            const platform_fee = parseFloat(row[mapping.platform_fee]) || 0;
            const ads_fee = parseFloat(row[mapping.ads_fee]) || 0;
            const shipping_fee_cost = parseFloat(row[mapping.shipping_fee_cost]) || 0;
            const total_expense = parseFloat(row[mapping.total_expense]) || 0;
            const refund_amount = parseFloat(row[mapping.refund_amount]) || 0;
            const net_earnings = parseFloat(row[mapping.net_earnings]) || 0;

            // Fetch old record to generate audit log
            const { rows: oldRecs } = await db.query(
              'SELECT id, gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings FROM market_orders WHERE store_id = $1 AND market_order_id = $2',
              [store_id, market_order_id]
            );

            if (oldRecs.length > 0) {
              resultId = oldRecs[0].id;
              // Update and audit changes
              const fieldsToAudit = { gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings };
              for (const [fName, newVal] of Object.entries(fieldsToAudit)) {
                const oldVal = parseFloat(oldRecs[0][fName]) || 0;
                if (oldVal !== newVal) {
                  await db.query(
                    `INSERT INTO sync_audit_log (id, import_log_id, record_table, record_id, field_name, old_value, new_value)
                     VALUES ($1, $2, 'market_orders', $3, $4, $5, $6)`,
                    [crypto.randomUUID(), logId, resultId, fName, oldVal.toString(), newVal.toString()]
                  );
                }
              }

              await db.queryWithUser(
                req.user.id,
                `UPDATE market_orders
                 SET order_date = $1, item_title = $2, buyer_name = $3, buyer_state = $4, gross_amount = $5, platform_fee = $6, ads_fee = $7, shipping_fee_cost = $8, total_expense = $9, refund_amount = $10, net_earnings = $11
                 WHERE id = $12`,
                [order_date, row[mapping.item_title], row[mapping.buyer_name], row[mapping.buyer_state], gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings, resultId]
              );
            } else {
              resultId = crypto.randomUUID();
              await db.queryWithUser(
                req.user.id,
                `INSERT INTO market_orders (id, store_id, market_order_id, order_date, item_title, buyer_name, buyer_state, gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
                [resultId, store_id, market_order_id, order_date, row[mapping.item_title], row[mapping.buyer_name], row[mapping.buyer_state], gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings]
              );
            }

            // Rebuild Matches
            await rebuildMatchesForMarketOrder(resultId);

          } else if (market_order_source === 'orders_report') {
            // Write only item_note_raw and shipped_date on existing market order
            const item_note_raw = row[mapping.item_note_raw];
            const shipped_date = row[mapping.shipped_date];

            const { rows: existing } = await db.query(
              'SELECT id FROM market_orders WHERE store_id = $1 AND market_order_id = $2',
              [store_id, market_order_id]
            );

            if (existing.length === 0) {
              throw new Error(`No matching market order exists with market_order_id: ${market_order_id}`);
            }

            resultId = existing[0].id;
            await db.queryWithUser(
              req.user.id,
              `UPDATE market_orders
               SET item_note_raw = $1, shipped_date = $2
               WHERE id = $3`,
              [item_note_raw, shipped_date, resultId]
            );

            // Rebuild Matches
            await rebuildMatchesForMarketOrder(resultId);
          }

        } else if (import_type === 'supplier_orders') {
          // Process supplier orders
          const source_vendor = row[mapping.source_vendor];
          const supplier_order_id = row[mapping.supplier_order_id];
          const supplier_order_date = row[mapping.supplier_order_date];
          const supplier_order_total = parseFloat(row[mapping.supplier_order_total]) || 0;

          if (!source_vendor || !supplier_order_id || !supplier_order_date || row[mapping.supplier_order_total] === undefined) {
            throw new Error(`Missing required fields: source_vendor, supplier_order_id, supplier_order_date, or supplier_order_total`);
          }

          const order_qty = parseInt(row[mapping.order_qty]) || 1;
          const unit_price = parseFloat(row[mapping.unit_price]) || 0;
          const shipping_cost = parseFloat(row[mapping.shipping_cost]) || 0;
          const price_adjustment = parseFloat(row[mapping.price_adjustment]) || 0;
          const discount_total = parseFloat(row[mapping.discount_total]) || 0;
          const other_total = parseFloat(row[mapping.other_total]) || 0;
          const tax_total = parseFloat(row[mapping.tax_total]) || 0;
          const refunded_amount = parseFloat(row[mapping.refunded_amount]) || 0;

          const { rows: oldRecs } = await db.query(
            'SELECT id, supplier_order_total, refunded_amount FROM supplier_orders WHERE store_id = $1 AND source_vendor = $2 AND supplier_order_id = $3',
            [store_id, source_vendor, supplier_order_id]
          );

          if (oldRecs.length > 0) {
            resultId = oldRecs[0].id;
            // Audit
            const fieldsToAudit = { supplier_order_total, refunded_amount };
            for (const [fName, newVal] of Object.entries(fieldsToAudit)) {
              const oldVal = parseFloat(oldRecs[0][fName]) || 0;
              if (oldVal !== newVal) {
                await db.query(
                  `INSERT INTO sync_audit_log (id, import_log_id, record_table, record_id, field_name, old_value, new_value)
                   VALUES ($1, $2, 'supplier_orders', $3, $4, $5, $6)`,
                  [crypto.randomUUID(), logId, resultId, fName, oldVal.toString(), newVal.toString()]
                );
              }
            }

            await db.queryWithUser(
              req.user.id,
              `UPDATE supplier_orders
               SET match_key = $1, supplier_store_name = $2, supplier_order_date = $3, supplier_order_status = $4, item_title = $5, order_qty = $6, unit_price = $7, shipping_cost = $8, price_adjustment = $9, discount_total = $10, other_total = $11, tax_total = $12, supplier_order_total = $13, payment_method = $14, tracking_number = $15, tracking_carrier = $16, buyer_name = $17, ship_state = $18, supplier_refund_status = $19, refunded_amount = $20, date_refunded = $21, supplier_notes = $22
               WHERE id = $23`,
              [row[mapping.match_key], row[mapping.supplier_store_name], supplier_order_date, row[mapping.supplier_order_status], row[mapping.item_title], order_qty, unit_price, shipping_cost, price_adjustment, discount_total, other_total, tax_total, supplier_order_total, row[mapping.payment_method], row[mapping.tracking_number], row[mapping.tracking_carrier], row[mapping.buyer_name], row[mapping.ship_state], row[mapping.supplier_refund_status], refunded_amount, row[mapping.date_refunded], row[mapping.supplier_notes], resultId]
            );
          } else {
            resultId = crypto.randomUUID();
            await db.queryWithUser(
              req.user.id,
              `INSERT INTO supplier_orders (id, store_id, source_vendor, supplier_store_name, supplier_order_id, match_key, supplier_order_date, supplier_order_status, item_title, order_qty, unit_price, shipping_cost, price_adjustment, discount_total, other_total, tax_total, supplier_order_total, payment_method, tracking_number, tracking_carrier, buyer_name, ship_state, supplier_refund_status, refunded_amount, date_refunded, supplier_notes)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)`,
              [resultId, store_id, source_vendor, row[mapping.supplier_store_name], supplier_order_id, row[mapping.match_key], supplier_order_date, row[mapping.supplier_order_status], row[mapping.item_title], order_qty, unit_price, shipping_cost, price_adjustment, discount_total, other_total, tax_total, supplier_order_total, row[mapping.payment_method], row[mapping.tracking_number], row[mapping.tracking_carrier], row[mapping.buyer_name], row[mapping.ship_state], row[mapping.supplier_refund_status], refunded_amount, row[mapping.date_refunded], row[mapping.supplier_notes]]
            );
          }

          // Rebuild Matches
          await rebuildMatchesForSupplierOrder(resultId);

        } else if (import_type === 'transactions') {
          // Process transactions
          const transaction_date = row[mapping.transaction_date];
          const transaction_type = row[mapping.transaction_type];

          if (!transaction_date || !transaction_type) {
            throw new Error(`Missing required fields: transaction_date or transaction_type`);
          }

          const net_amount = parseFloat(row[mapping.net_amount]) || null;
          const gross_transaction_amount = parseFloat(row[mapping.gross_transaction_amount]) || null;

          // Compute row hash for duplicate detection
          const rHash = crypto.createHash('md5').update(JSON.stringify(row)).digest('hex');

          const { rows: duplicateTxs } = await db.query(
            'SELECT id FROM transactions WHERE store_id = $1 AND row_hash = $2',
            [store_id, rHash]
          );

          if (duplicateTxs.length > 0) {
            // Write row_status = skipped_duplicate
            await db.query(
              'INSERT INTO import_log_rows (id, import_log_id, row_number, row_status, raw_row_data, error_reason) VALUES ($1, $2, $3, $4, $5, NULL)',
              [crypto.randomUUID(), logId, rowNum, 'skipped_duplicate', JSON.stringify(row)]
            );
            skippedCount++;
            continue;
          }

          resultId = crypto.randomUUID();
          await db.queryWithUser(
            req.user.id,
            `INSERT INTO transactions (id, store_id, transaction_date, transaction_type, market_order_id, net_amount, gross_transaction_amount, payout_batch_id, payout_date, payout_status, item_title, description, row_hash)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [resultId, store_id, transaction_date, transaction_type, row[mapping.market_order_id], net_amount, gross_transaction_amount, row[mapping.payout_batch_id], row[mapping.payout_date], row[mapping.payout_status], row[mapping.item_title], row[mapping.description], rHash]
          );
        }

        // Successfully imported
        await db.query(
          'INSERT INTO import_log_rows (id, import_log_id, row_number, row_status, raw_row_data, created_record_id) VALUES ($1, $2, $3, $4, $5, $6)',
          [crypto.randomUUID(), logId, rowNum, 'success', JSON.stringify(row), resultId]
        );
        successCount++;

      } catch (err) {
        // Log individual failed rows
        await db.query(
          'INSERT INTO import_log_rows (id, import_log_id, row_number, row_status, raw_row_data, error_reason) VALUES ($1, $2, $3, $4, $5, $6)',
          [crypto.randomUUID(), logId, rowNum, 'failed', JSON.stringify(row), err.message || 'Unknown parsing error']
        );
        failedCount++;
      }
    }

    // 3. Finalize import log counts and status
    const status = failedCount > 0 ? (successCount > 0 ? 'completed_with_errors' : 'failed') : 'completed';
    await db.query(
      `UPDATE import_logs
       SET total_rows = $1, success_rows = $2, failed_rows = $3, skipped_rows = $4, status = $5, completed_at = CURRENT_TIMESTAMP
       WHERE id = $6`,
      [rows_data.length, successCount, failedCount, skippedCount, status, logId]
    );

    res.json({ id: logId, status, successCount, failedCount, skippedCount });
  } catch (err) {
    console.error('Import Center file process error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// Fix & Retry API Endpoint
app.post('/api/import-center/fix-retry/:rowId', requireAuth, enforcePermission('import_center', 'edit'), async (req, res) => {
  const { rowId } = req.params;
  const { corrected_data } = req.body; // Map containing the keys and corrected values

  try {
    const { rows: logRows } = await db.query('SELECT * FROM import_log_rows WHERE id = $1', [rowId]);
    if (logRows.length === 0) return res.status(404).json({ error: 'Import row not found' });
    const logRow = logRows[0];

    // Fetch parent import log details
    const { rows: logs } = await db.query('SELECT * FROM import_logs WHERE id = $1', [logRow.import_log_id]);
    const log = logs[0];

    const store_id = log.store_id;
    const import_type = log.import_type;
    const market_order_source = log.market_order_source;

    let resultId = null;

    if (import_type === 'market_orders') {
      const market_order_id = corrected_data.market_order_id;
      const order_date = corrected_data.order_date;

      if (!market_order_id || !order_date) {
        return res.status(400).json({ error: 'market_order_id and order_date are required' });
      }

      if (market_order_source === 'earnings') {
        const { rows: oldRecs } = await db.query(
          'SELECT id FROM market_orders WHERE store_id = $1 AND market_order_id = $2',
          [store_id, market_order_id]
        );

        if (oldRecs.length > 0) {
          resultId = oldRecs[0].id;
          await db.queryWithUser(
            req.user.id,
            `UPDATE market_orders
             SET order_date = $1, item_title = $2, buyer_name = $3, buyer_state = $4, gross_amount = $5, platform_fee = $6, ads_fee = $7, shipping_fee_cost = $8, total_expense = $9, refund_amount = $10, net_earnings = $11
             WHERE id = $12`,
            [order_date, corrected_data.item_title, corrected_data.buyer_name, corrected_data.buyer_state, parseFloat(corrected_data.gross_amount) || 0, parseFloat(corrected_data.platform_fee) || 0, parseFloat(corrected_data.ads_fee) || 0, parseFloat(corrected_data.shipping_fee_cost) || 0, parseFloat(corrected_data.total_expense) || 0, parseFloat(corrected_data.refund_amount) || 0, parseFloat(corrected_data.net_earnings) || 0, resultId]
          );
        } else {
          resultId = crypto.randomUUID();
          await db.queryWithUser(
            req.user.id,
            `INSERT INTO market_orders (id, store_id, market_order_id, order_date, item_title, buyer_name, buyer_state, gross_amount, platform_fee, ads_fee, shipping_fee_cost, total_expense, refund_amount, net_earnings)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [resultId, store_id, market_order_id, order_date, corrected_data.item_title, corrected_data.buyer_name, corrected_data.buyer_state, parseFloat(corrected_data.gross_amount) || 0, parseFloat(corrected_data.platform_fee) || 0, parseFloat(corrected_data.ads_fee) || 0, parseFloat(corrected_data.shipping_fee_cost) || 0, parseFloat(corrected_data.total_expense) || 0, parseFloat(corrected_data.refund_amount) || 0, parseFloat(corrected_data.net_earnings) || 0]
          );
        }

        await rebuildMatchesForMarketOrder(resultId);

      } else if (market_order_source === 'orders_report') {
        const { rows: existing } = await db.query(
          'SELECT id FROM market_orders WHERE store_id = $1 AND market_order_id = $2',
          [store_id, market_order_id]
        );

        if (existing.length === 0) {
          return res.status(400).json({ error: `No matching market order exists with market_order_id: ${market_order_id}` });
        }

        resultId = existing[0].id;
        await db.queryWithUser(
          req.user.id,
          `UPDATE market_orders
           SET item_note_raw = $1, shipped_date = $2
           WHERE id = $3`,
          [corrected_data.item_note_raw, corrected_data.shipped_date, resultId]
        );

        await rebuildMatchesForMarketOrder(resultId);
      }

    } else if (import_type === 'supplier_orders') {
      const source_vendor = corrected_data.source_vendor;
      const supplier_order_id = corrected_data.supplier_order_id;
      const supplier_order_date = corrected_data.supplier_order_date;
      const supplier_order_total = parseFloat(corrected_data.supplier_order_total);

      if (!source_vendor || !supplier_order_id || !supplier_order_date || corrected_data.supplier_order_total === undefined) {
        return res.status(400).json({ error: 'source_vendor, supplier_order_id, supplier_order_date, and supplier_order_total are required' });
      }

      const { rows: oldRecs } = await db.query(
        'SELECT id FROM supplier_orders WHERE store_id = $1 AND source_vendor = $2 AND supplier_order_id = $3',
        [store_id, source_vendor, supplier_order_id]
      );

      if (oldRecs.length > 0) {
        resultId = oldRecs[0].id;
        await db.queryWithUser(
          req.user.id,
          `UPDATE supplier_orders
           SET match_key = $1, supplier_store_name = $2, supplier_order_date = $3, supplier_order_status = $4, item_title = $5, order_qty = $6, unit_price = $7, shipping_cost = $8, price_adjustment = $9, discount_total = $10, other_total = $11, tax_total = $12, supplier_order_total = $13, payment_method = $14, tracking_number = $15, tracking_carrier = $16, buyer_name = $17, ship_state = $18, supplier_refund_status = $19, refunded_amount = $20, date_refunded = $21, supplier_notes = $22
           WHERE id = $23`,
          [corrected_data.match_key, corrected_data.supplier_store_name, supplier_order_date, corrected_data.supplier_order_status, corrected_data.item_title, parseInt(corrected_data.order_qty) || 1, parseFloat(corrected_data.unit_price) || 0, parseFloat(corrected_data.shipping_cost) || 0, parseFloat(corrected_data.price_adjustment) || 0, parseFloat(corrected_data.discount_total) || 0, parseFloat(corrected_data.other_total) || 0, parseFloat(corrected_data.tax_total) || 0, supplier_order_total, corrected_data.payment_method, corrected_data.tracking_number, corrected_data.tracking_carrier, corrected_data.buyer_name, corrected_data.ship_state, corrected_data.supplier_refund_status, parseFloat(corrected_data.refunded_amount) || 0, corrected_data.date_refunded, corrected_data.supplier_notes, resultId]
        );
      } else {
        resultId = crypto.randomUUID();
        await db.queryWithUser(
          req.user.id,
          `INSERT INTO supplier_orders (id, store_id, source_vendor, supplier_store_name, supplier_order_id, match_key, supplier_order_date, supplier_order_status, item_title, order_qty, unit_price, shipping_cost, price_adjustment, discount_total, other_total, tax_total, supplier_order_total, payment_method, tracking_number, tracking_carrier, buyer_name, ship_state, supplier_refund_status, refunded_amount, date_refunded, supplier_notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)`,
          [resultId, store_id, source_vendor, corrected_data.supplier_store_name, supplier_order_id, corrected_data.match_key, supplier_order_date, corrected_data.supplier_order_status, corrected_data.item_title, parseInt(corrected_data.order_qty) || 1, parseFloat(corrected_data.unit_price) || 0, parseFloat(corrected_data.shipping_cost) || 0, parseFloat(corrected_data.price_adjustment) || 0, parseFloat(corrected_data.discount_total) || 0, parseFloat(corrected_data.other_total) || 0, parseFloat(corrected_data.tax_total) || 0, supplier_order_total, corrected_data.payment_method, corrected_data.tracking_number, corrected_data.tracking_carrier, corrected_data.buyer_name, corrected_data.ship_state, corrected_data.supplier_refund_status, parseFloat(corrected_data.refunded_amount) || 0, corrected_data.date_refunded, corrected_data.supplier_notes]
        );
      }

      await rebuildMatchesForSupplierOrder(resultId);
    }

    // Update row status to success
    await db.query(
      `UPDATE import_log_rows
       SET row_status = 'success', raw_row_data = $1, error_reason = NULL, created_record_id = $2
       WHERE id = $3`,
      [JSON.stringify(corrected_data), resultId, rowId]
    );

    // Adjust parent counts
    const success_rows = log.success_rows + 1;
    const failed_rows = log.failed_rows - 1;
    const parentStatus = failed_rows > 0 ? (success_rows > 0 ? 'completed_with_errors' : 'failed') : 'completed';

    await db.query(
      'UPDATE import_logs SET success_rows = $1, failed_rows = $2, status = $3 WHERE id = $4',
      [success_rows, failed_rows, parentStatus, log.id]
    );

    res.json({ success: true, created_record_id: resultId });
  } catch (err) {
    console.error('Fix & Retry error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});


// =========================================================
// MODULE 9: REPORTING API ENDPOINTS
// =========================================================

// Live query helper for calculating Monthly P&L and store-level Statements
app.get('/api/reporting/monthly-pl', requireAuth, enforcePermission('reporting', 'view'), async (req, res) => {
  const { store_id, include_disputed } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    const { rows: disputeOptions } = await db.query("SELECT option_label FROM custom_field_options WHERE field_key = 'dispute_status' AND excludes_from_calculations = true AND is_active = true");
    const excludedDisputeLabels = disputeOptions.map(o => o.option_label);

    const storePlaceholders = targetStoreIds.map((_, i) => `$${i + 1}`).join(',');

    // Query 1: Market Orders
    let marketOrdersQuery = `
      SELECT id, order_date, gross_amount, platform_fee, ads_fee, shipping_fee_cost, other_fee, refund_amount, net_earnings, dispute_status
      FROM market_orders
      WHERE store_id IN (${storePlaceholders})
    `;
    const { rows: marketOrders } = await db.queryWithUser(req.user.id, marketOrdersQuery, targetStoreIds);

    // Query 2: Supplier Orders
    let supplierOrdersQuery = `
      SELECT id, supplier_order_date, total_cost, dispute_status
      FROM supplier_orders
      WHERE store_id IN (${storePlaceholders})
    `;
    const { rows: supplierOrders } = await db.queryWithUser(req.user.id, supplierOrdersQuery, targetStoreIds);

    // Query 3: Order Matches (Deduplicate matched COGS)
    let orderMatchesQuery = `
      SELECT DISTINCT ON (supplier_order_id) market_order_id, supplier_order_id
      FROM order_matches
      WHERE match_status = 'matched' AND market_order_id IN (
         SELECT id FROM market_orders WHERE store_id IN (${storePlaceholders})
      ) AND supplier_order_id IN (
         SELECT id FROM supplier_orders WHERE store_id IN (${storePlaceholders})
      )
    `;
    const { rows: orderMatches } = await db.queryWithUser(req.user.id, orderMatchesQuery, targetStoreIds);

    // Query 4: Income
    let incomeQuery = `SELECT amount, income_date FROM income WHERE store_id IN (${storePlaceholders})`;
    const { rows: incomeRows } = await db.queryWithUser(req.user.id, incomeQuery, targetStoreIds);

    // Query 5: Expense
    let expenseQuery = `SELECT amount, expense_date FROM expenses WHERE store_id IN (${storePlaceholders})`;
    const { rows: expenseRows } = await db.queryWithUser(req.user.id, expenseQuery, targetStoreIds);

    // Helper map of dispute statuses for exclusion checking
    const mDisputeMap = {};
    marketOrders.forEach(o => { mDisputeMap[o.id] = o.dispute_status; });
    const sDisputeMap = {};
    supplierOrders.forEach(o => { sDisputeMap[o.id] = o.dispute_status; });

    // Helper function to check if order is excluded
    const isExcluded = (moId, soId = null) => {
      if (include_disputed === 'true') return false;
      if (moId && excludedDisputeLabels.includes(mDisputeMap[moId])) return true;
      if (soId && excludedDisputeLabels.includes(sDisputeMap[soId])) return true;
      return false;
    };

    // Calculate excluded orders count
    let excludedCount = 0;
    marketOrders.forEach(o => {
      if (include_disputed !== 'true' && excludedDisputeLabels.includes(o.dispute_status)) excludedCount++;
    });
    supplierOrders.forEach(o => {
      if (include_disputed !== 'true' && excludedDisputeLabels.includes(o.dispute_status)) excludedCount++;
    });

    // Grouping by Month (YYYY-MM)
    const monthsData = {};

    const getMonthKey = (dateStr) => {
      if (!dateStr) return 'Unknown';
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return 'Unknown';
      const year = d.getUTCFullYear();
      const month = String(d.getUTCMonth() + 1).padStart(2, '0');
      return `${year}-${month}`;
    };

    marketOrders.forEach(o => {
      if (isExcluded(o.id)) return;
      const mKey = getMonthKey(o.order_date);
      if (!monthsData[mKey]) monthsData[mKey] = { gross_revenue: 0, platform_fees: 0, ads_fees: 0, shipping_cost: 0, other_fees: 0, refunds: 0, net_earnings: 0, cogs: 0, other_income: 0, other_expenses: 0 };

      monthsData[mKey].gross_revenue += parseFloat(o.gross_amount) || 0;
      monthsData[mKey].platform_fees += parseFloat(o.platform_fee) || 0;
      monthsData[mKey].ads_fees += parseFloat(o.ads_fee) || 0;
      monthsData[mKey].shipping_cost += parseFloat(o.shipping_fee_cost) || 0;
      monthsData[mKey].other_fees += parseFloat(o.other_fee) || 0;
      monthsData[mKey].refunds += parseFloat(o.refund_amount) || 0;
      monthsData[mKey].net_earnings += parseFloat(o.net_earnings) || 0;
    });

    // Calculate COGS using order matches map
    const supplierOrdersMap = {};
    supplierOrders.forEach(s => { supplierOrdersMap[s.id] = s; });

    orderMatches.forEach(m => {
      if (isExcluded(m.market_order_id, m.supplier_order_id)) return;
      const sOrder = supplierOrdersMap[m.supplier_order_id];
      if (!sOrder) return;

      const mOrder = marketOrders.find(mo => mo.id === m.market_order_id);
      if (!mOrder) return;

      const mKey = getMonthKey(mOrder.order_date);
      if (!monthsData[mKey]) monthsData[mKey] = { gross_revenue: 0, platform_fees: 0, ads_fees: 0, shipping_cost: 0, other_fees: 0, refunds: 0, net_earnings: 0, cogs: 0, other_income: 0, other_expenses: 0 };

      monthsData[mKey].cogs += parseFloat(sOrder.total_cost) || 0;
    });

    incomeRows.forEach(inc => {
      const mKey = getMonthKey(inc.income_date);
      if (!monthsData[mKey]) monthsData[mKey] = { gross_revenue: 0, platform_fees: 0, ads_fees: 0, shipping_cost: 0, other_fees: 0, refunds: 0, net_earnings: 0, cogs: 0, other_income: 0, other_expenses: 0 };
      monthsData[mKey].other_income += parseFloat(inc.amount) || 0;
    });

    expenseRows.forEach(exp => {
      const mKey = getMonthKey(exp.expense_date);
      if (!monthsData[mKey]) monthsData[mKey] = { gross_revenue: 0, platform_fees: 0, ads_fees: 0, shipping_cost: 0, other_fees: 0, refunds: 0, net_earnings: 0, cogs: 0, other_income: 0, other_expenses: 0 };
      monthsData[mKey].other_expenses += parseFloat(exp.amount) || 0;
    });

    // Sort Month columns chronologically
    const sortedMonthKeys = Object.keys(monthsData).sort();
    const finalReport = {};

    sortedMonthKeys.forEach(m => {
      const d = monthsData[m];
      const net_profit = d.net_earnings - d.cogs;
      const adj_net_profit = net_profit + d.other_income - d.other_expenses;

      finalReport[m] = {
        gross_revenue: d.gross_revenue,
        platform_fees: d.platform_fees,
        ads_fees: d.ads_fees,
        shipping_cost: d.shipping_cost,
        other_fees: d.other_fees,
        refunds: d.refunds,
        net_earnings: d.net_earnings,
        cogs: d.cogs,
        net_profit: net_profit,
        other_income: d.other_income,
        other_expenses: d.other_expenses,
        adjusted_net_profit: adj_net_profit
      };
    });

    res.json({ report: finalReport, excludedCount });
  } catch (err) {
    console.error('P&L live reporting error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET drilldown detailed raw rows
app.get('/api/reporting/pl-drilldown', requireAuth, async (req, res) => {
  const { store_id, month, line_item, include_disputed } = req.query;
  try {
    const { storeIds } = await getAccessibleResources(req.user);
    let targetStoreIds = storeIds;

    if (store_id && store_id !== 'all') {
      const selectedIds = store_id.split(',');
      targetStoreIds = selectedIds.filter(id => storeIds.includes(id));
    }

    if (targetStoreIds.length === 0) {
      return res.json([]);
    }

    const { rows: disputeOptions } = await db.query("SELECT option_label FROM custom_field_options WHERE field_key = 'dispute_status' AND excludes_from_calculations = true AND is_active = true");
    const excludedDisputeLabels = disputeOptions.map(o => o.option_label);

    const storePlaceholders = targetStoreIds.map((_, i) => `$${i + 1}`).join(',');

    let queryText = '';
    const params = [...targetStoreIds];

    // Filter by month (YYYY-MM)
    const year = month.split('-')[0];
    const monthNum = month.split('-')[1];

    if (line_item === 'other_income') {
      queryText = `
        SELECT inc.*, s.name as store_name, u.full_name as created_by
        FROM income inc
        JOIN stores s ON inc.store_id = s.id
        JOIN users u ON inc.created_by_user_id = u.id
        WHERE inc.store_id IN (${storePlaceholders}) AND strftime('%Y-%m', inc.income_date) = $${params.length + 1}
      `;
      // SQLite uses strftime for month parsing. On Postgres, we can write: EXTRACT(year from income_date) = y and EXTRACT(month from income_date) = m
      // Since db.js maps postgres, we can use a universal strftime mapper or write simple Postgres/SQLite compatible query
      if (usePostgres) {
        queryText = `
          SELECT inc.*, s.name as store_name, u.full_name as created_by
          FROM income inc
          JOIN stores s ON inc.store_id = s.id
          JOIN users u ON inc.created_by_user_id = u.id
          WHERE inc.store_id IN (${storePlaceholders}) AND to_char(inc.income_date, 'YYYY-MM') = $${params.length + 1}
        `;
      }
      params.push(month);
    } else if (line_item === 'other_expenses') {
      queryText = `
        SELECT exp.*, s.name as store_name, u.full_name as created_by
        FROM expenses exp
        JOIN stores s ON exp.store_id = s.id
        JOIN users u ON exp.created_by_user_id = u.id
        WHERE exp.store_id IN (${storePlaceholders}) AND strftime('%Y-%m', exp.expense_date) = $${params.length + 1}
      `;
      if (usePostgres) {
        queryText = `
          SELECT exp.*, s.name as store_name, u.full_name as created_by
          FROM expenses exp
          JOIN stores s ON exp.store_id = s.id
          JOIN users u ON exp.created_by_user_id = u.id
          WHERE exp.store_id IN (${storePlaceholders}) AND to_char(exp.expense_date, 'YYYY-MM') = $${params.length + 1}
        `;
      }
      params.push(month);
    } else if (line_item === 'cogs') {
      // Return linked supplier orders contributing to COGS
      let subQuery = `
        SELECT DISTINCT ON (supplier_order_id) supplier_order_id
        FROM order_matches
        WHERE match_status = 'matched' AND market_order_id IN (
           SELECT id FROM market_orders WHERE store_id IN (${storePlaceholders}) AND strftime('%Y-%m', order_date) = $${params.length + 1}
        )
      `;
      if (usePostgres) {
        subQuery = `
          SELECT DISTINCT ON (supplier_order_id) supplier_order_id
          FROM order_matches
          WHERE match_status = 'matched' AND market_order_id IN (
             SELECT id FROM market_orders WHERE store_id IN (${storePlaceholders}) AND to_char(order_date, 'YYYY-MM') = $${params.length + 1}
          )
        `;
      }
      queryText = `
        SELECT so.*, s.name as store_name
        FROM supplier_orders so
        JOIN stores s ON so.store_id = s.id
        WHERE so.id IN (${subQuery})
      `;
      if (include_disputed !== 'true' && excludedDisputeLabels.length > 0) {
        const disputePlaceholders = excludedDisputeLabels.map((_, i) => `$${params.length + 2 + i}`).join(',');
        queryText += ` AND (so.dispute_status IS NULL OR so.dispute_status NOT IN (${disputePlaceholders}))`;
      }
      params.push(month);
      if (include_disputed !== 'true') {
        params.push(...excludedDisputeLabels);
      }
    } else {
      // Returns contributing Market Orders
      queryText = `
        SELECT mo.*, s.name as store_name
        FROM market_orders mo
        JOIN stores s ON mo.store_id = s.id
        WHERE mo.store_id IN (${storePlaceholders}) AND strftime('%Y-%m', mo.order_date) = $${params.length + 1}
      `;
      if (usePostgres) {
        queryText = `
          SELECT mo.*, s.name as store_name
          FROM market_orders mo
          JOIN stores s ON mo.store_id = s.id
          WHERE mo.store_id IN (${storePlaceholders}) AND to_char(mo.order_date, 'YYYY-MM') = $${params.length + 1}
        `;
      }
      if (include_disputed !== 'true' && excludedDisputeLabels.length > 0) {
        const disputePlaceholders = excludedDisputeLabels.map((_, i) => `$${params.length + 2 + i}`).join(',');
        queryText += ` AND (mo.dispute_status IS NULL OR mo.dispute_status NOT IN (${disputePlaceholders}))`;
      }
      params.push(month);
      if (include_disputed !== 'true') {
        params.push(...excludedDisputeLabels);
      }
    }

    const { rows } = await db.queryWithUser(req.user.id, queryText, params);
    res.json(rows);
  } catch (err) {
    console.error('P&L drilldown error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET Monthly Store Statement
app.get('/api/reporting/store-statement', requireAuth, enforcePermission('reporting', 'view'), async (req, res) => {
  const { store_id, month, include_disputed } = req.query;
  if (!store_id || !month) {
    return res.status(400).json({ error: 'store_id and month are required' });
  }

  try {
    const { storeIds } = await getAccessibleResources(req.user);
    if (!storeIds.includes(store_id)) {
      return res.status(403).json({ error: 'Access denied to this store' });
    }

    const { rows: disputeOptions } = await db.query("SELECT option_label FROM custom_field_options WHERE field_key = 'dispute_status' AND excludes_from_calculations = true AND is_active = true");
    const excludedDisputeLabels = disputeOptions.map(o => o.option_label);

    let queryText = `
      SELECT mo.*, s.name as store_name
      FROM market_orders mo
      JOIN stores s ON mo.store_id = s.id
      WHERE mo.store_id = $1 AND strftime('%Y-%m', mo.order_date) = $2
    `;
    if (usePostgres) {
      queryText = `
        SELECT mo.*, s.name as store_name
        FROM market_orders mo
        JOIN stores s ON mo.store_id = s.id
        WHERE mo.store_id = $1 AND to_char(mo.order_date, 'YYYY-MM') = $2
      `;
    }

    const { rows: marketOrders } = await db.queryWithUser(req.user.id, queryText, [store_id, month]);

    // Fetch linked supplier orders for COGS
    let matchedCOGSQuery = `
      SELECT DISTINCT ON (om.supplier_order_id) om.market_order_id, so.total_cost, so.dispute_status as supplier_dispute_status, so.id as supplier_id
      FROM order_matches om
      JOIN supplier_orders so ON om.supplier_order_id = so.id
      WHERE om.match_status = 'matched' AND om.market_order_id IN (
         SELECT id FROM market_orders WHERE store_id = $1 AND strftime('%Y-%m', order_date) = $2
      )
    `;
    if (usePostgres) {
      matchedCOGSQuery = `
        SELECT DISTINCT ON (om.supplier_order_id) om.market_order_id, so.total_cost, so.dispute_status as supplier_dispute_status, so.id as supplier_id
        FROM order_matches om
        JOIN supplier_orders so ON om.supplier_order_id = so.id
        WHERE om.match_status = 'matched' AND om.market_order_id IN (
           SELECT id FROM market_orders WHERE store_id = $1 AND to_char(order_date, 'YYYY-MM') = $2
        )
      `;
    }

    const { rows: matchedCOGS } = await db.queryWithUser(req.user.id, matchedCOGSQuery, [store_id, month]);

    // Format rows
    const statementRows = marketOrders.map(mo => {
      // Find linked COGS
      const cogsItems = matchedCOGS.filter(c => c.market_order_id === mo.id);

      let cogs = 0;
      let isExcluded = false;

      cogsItems.forEach(c => {
        if (include_disputed !== 'true' && excludedDisputeLabels.includes(c.supplier_dispute_status)) {
          // Excluded at supplier level
          return;
        }
        cogs += parseFloat(c.total_cost) || 0;
      });

      if (include_disputed !== 'true') {
        if (excludedDisputeLabels.includes(mo.dispute_status)) {
          isExcluded = true;
        }
        const hasExcludedSupplier = cogsItems.some(c => excludedDisputeLabels.includes(c.supplier_dispute_status));
        if (hasExcludedSupplier && cogs === 0 && cogsItems.length > 0) {
          // If all cogs were excluded but exists
          isExcluded = true;
        }
      }

      return {
        id: mo.id,
        order_date: mo.order_date,
        market_order_id: mo.market_order_id,
        item_title: mo.item_title,
        gross_amount: parseFloat(mo.gross_amount) || 0,
        net_earnings: parseFloat(mo.net_earnings) || 0,
        cogs: cogs,
        order_status: mo.order_status,
        dispute_status: mo.dispute_status,
        net_profit: (parseFloat(mo.net_earnings) || 0) - cogs,
        comments: mo.comments,
        is_excluded: isExcluded
      };
    });

    res.json(statementRows);
  } catch (err) {
    console.error('GET store statement error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// Fallback to React Frontend in Production
const distPath = path.join(process.cwd(), 'dist');
app.use(express.static(distPath));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'API route not found' });
  }

  const indexHtmlPath = path.join(distPath, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    res.sendFile(indexHtmlPath);
  } else {
    res.send('x360 Ecom Finance App backend is running. Build the frontend to view the UI.');
  }
});

// Start Server
app.listen(port, () => {
  console.log(`x360 Ecom Finance App server running on port ${port}`);
  bootstrapAdmin();
});
