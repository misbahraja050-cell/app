import React, { useState, useEffect, useRef } from 'react';
import {
  Users, ShieldAlert, Settings, LogOut, Plus, Edit2, Trash2, Check, X,
  ChevronDown, Building, Store, Filter, RefreshCw, AlertTriangle, Eye, EyeOff,
  ShoppingBag, Truck, CheckSquare, List, DollarSign, ArrowDownLeft, UploadCloud,
  FileText, TrendingUp, Info, HelpCircle, ArrowRight, Download, RefreshCw as ResetIcon
} from 'lucide-react';

const API_BASE = '/api';

export default function App() {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState('');
  const [loginEmail, setLoginEmail] = useState('admin@x360.com');
  const [loginError, setLoginError] = useState('');
  const [activeTab, setActiveTab] = useState('market_orders');

  // Selector State (Cascading)
  const [businesses, setBusinesses] = useState([]);
  const [stores, setStores] = useState([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState('all');
  const [selectedStoreIds, setSelectedStoreIds] = useState([]);
  const [storeSelectorOpen, setStoreSelectorOpen] = useState(false);
  const [busSelectorOpen, setStoreBusOpen] = useState(false);

  // Custom Options State
  const [customOptions, setCustomOptions] = useState([]);

  // Data Loading States
  const [marketOrders, setMarketOrders] = useState([]);
  const [supplierOrders, setSupplierOrders] = useState([]);
  const [orderMatches, setOrderMatches] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [income, setIncome] = useState([]);
  const [importLogs, setImportLogs] = useState([]);

  // Filters State
  const [filterDates, setFilterDates] = useState({ start: '', end: '' });
  const [filterStatus, setFilterStatus] = useState('');
  const [filterDisputeStatus, setFilterDisputeStatus] = useState('');
  const [filterTracker, setFilterTracker] = useState('');
  const [filterTeam, setFilterTeam] = useState('');
  const [filterReview, setFilterReview] = useState('');
  const [filterVendor, setFilterVendor] = useState('');
  const [filterMatchStatus, setFilterMatchStatus] = useState('');
  const [filterLinked, setFilterLinked] = useState('');

  // Modals & Forms
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editRecord, setEditRecord] = useState(null);
  const [editForm, setEditForm] = useState({});

  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkTarget, setLinkRecord] = useState(null); // the match row
  const [linkSearchTerm, setLinkSearchTerm] = useState('');
  const [linkSearchResults, setLinkSearchResults] = useState([]);

  const [entryModalOpen, setEntryModalOpen] = useState(false); // for Expenses & Income
  const [entryType, setEntryType] = useState('expense'); // expense or income
  const [entryForm, setEntryForm] = useState({
    invoice_id: '',
    reference_id: '',
    vendor_name: '',
    source_name: '',
    invoice_url: '',
    expense_date: '',
    income_date: '',
    amount: '',
    description: '',
    linked_order_id: '',
    linked_supplier_order_id: '',
    va_team: '',
    store_id: ''
  });

  // Import Center State
  const [importType, setImportType] = useState('market_orders');
  const [marketOrderSource, setMarketOrderSource] = useState('earnings');
  const [importFile, setImportFile] = useState(null);
  const [importHeaders, setImportHeaders] = useState([]);
  const [importRows, setImportRows] = useState([]);
  const [importMapping, setImportMapping] = useState({});
  const [importStep, setImportStep] = useState(1); // 1: Select, 2: Map & Preview, 3: Logs
  const [selectedLog, setSelectedLog] = useState(null);
  const [logRows, setLogRows] = useState([]);
  const [logRowsView, setLogRowsView] = useState('success'); // success or failed
  const [fixRow, setFixRow] = useState(null);
  const [fixForm, setFixForm] = useState({});

  // Reporting State
  const [reportingView, setReportingView] = useState('monthly_pl'); // pl or store_statement
  const [includeDisputed, setIncludeDisputed] = useState(false);
  const [plReport, setPlReport] = useState({});
  const [plExcludedCount, setPlExcludedCount] = useState(0);
  const [statementRows, setStatementRows] = useState([]);
  const [statementMonth, setStatementMonth] = useState('');
  const [drilldownModalOpen, setDrilldownModalOpen] = useState(false);
  const [drilldownMonth, setDrilldownMonth] = useState('');
  const [drilldownLineItem, setDrilldownLineItem] = useState('');
  const [drilldownRows, setDrilldownRows] = useState([]);

  // Users & Permissions State
  const [usersList, setUsersList] = useState([]);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditUser] = useState(null);
  const [userForm, setUserForm] = useState({
    email: '',
    auth_user_id: '',
    full_name: '',
    role: 'bookkeeper',
    status: 'active',
    access: { businesses: [], stores: [] },
    permissions: []
  });

  // Custom Field Settings
  const [customFieldForm, setCustomFieldForm] = useState({ option_label: '', excludes_from_calculations: false, sort_order: 0 });
  const [editingOptionId, setEditingOptionId] = useState(null);

  // File Upload Helper
  const fileInputRef = useRef(null);

  // Load Session
  useEffect(() => {
    const savedUser = localStorage.getItem('x360_user');
    const savedToken = localStorage.getItem('x360_token');
    if (savedUser && savedToken) {
      setUser(JSON.parse(savedUser));
      setToken(savedToken);
    }
  }, []);

  // Fetch Master Data once logged in or selector scoped store changes
  useEffect(() => {
    if (user && token) {
      fetchSelectorData();
      fetchCustomOptions();
      if (user.role === 'admin') {
        fetchUsers();
      }
    }
  }, [user, token]);

  useEffect(() => {
    if (user && token) {
      fetchCurrentTabData();
    }
  }, [activeTab, selectedStoreIds, selectedBusinessId, filterDates, filterStatus, filterDisputeStatus, filterTracker, filterTeam, filterReview, filterVendor, filterMatchStatus, filterLinked, includeDisputed, statementMonth]);

  const getAuthHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  });

  const fetchSelectorData = async () => {
    try {
      const bRes = await fetch(`${API_BASE}/businesses`, { headers: getAuthHeaders() });
      const bData = await bRes.json();
      setBusinesses(bData || []);

      const sRes = await fetch(`${API_BASE}/stores`, { headers: getAuthHeaders() });
      const sData = await sRes.json();
      setStores(sData || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchCustomOptions = async () => {
    try {
      const res = await fetch(`${API_BASE}/custom-field-options`, { headers: getAuthHeaders() });
      const data = await res.json();
      setCustomOptions(data || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchUsers = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/users`, { headers: getAuthHeaders() });
      const data = await res.json();
      setUsersList(data || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchCurrentTabData = () => {
    const store_id = selectedStoreIds.join(',');
    const start_date = filterDates.start;
    const end_date = filterDates.end;

    if (activeTab === 'market_orders') {
      fetchMarketOrders(store_id, start_date, end_date);
    } else if (activeTab === 'supplier_orders') {
      fetchSupplierOrders(store_id, start_date, end_date);
    } else if (activeTab === 'order_matching') {
      fetchOrderMatches(store_id);
    } else if (activeTab === 'transactions') {
      fetchTransactions(store_id, start_date, end_date);
    } else if (activeTab === 'expense') {
      fetchExpenses(store_id, start_date, end_date);
    } else if (activeTab === 'income') {
      fetchIncome(store_id, start_date, end_date);
    } else if (activeTab === 'import_center') {
      fetchImportLogs(store_id);
    } else if (activeTab === 'reporting') {
      if (reportingView === 'monthly_pl') {
        fetchMonthlyPL(store_id);
      } else if (reportingView === 'store_statement') {
        fetchStoreStatement(selectedStoreIds[0] || 'all');
      }
    }
  };

  // FETCH IMPLEMENTATIONS
  const fetchMarketOrders = async (store_id, start_date, end_date) => {
    try {
      let url = `${API_BASE}/market-orders?store_id=${store_id}&start_date=${start_date}&end_date=${end_date}&order_status=${filterStatus}&dispute_status=${filterDisputeStatus}&order_tracker=${filterTracker}&va_team=${filterTeam}&review_status=${filterReview}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setMarketOrders(data || []);
    } catch (e) { console.error(e); }
  };

  const fetchSupplierOrders = async (store_id, start_date, end_date) => {
    try {
      let url = `${API_BASE}/supplier-orders?store_id=${store_id}&source_vendor=${filterVendor}&start_date=${start_date}&end_date=${end_date}&dispute_status=${filterDisputeStatus}&order_tracker=${filterTracker}&va_team=${filterTeam}&review_status=${filterReview}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setSupplierOrders(data || []);
    } catch (e) { console.error(e); }
  };

  const fetchOrderMatches = async (store_id) => {
    try {
      let url = `${API_BASE}/order-matches?store_id=${store_id}&match_status=${filterMatchStatus}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setOrderMatches(data || []);
    } catch (e) { console.error(e); }
  };

  const fetchTransactions = async (store_id, start_date, end_date) => {
    try {
      let url = `${API_BASE}/transactions?store_id=${store_id}&start_date=${start_date}&end_date=${end_date}&transaction_type=${filterStatus}&payout_batch_id=${filterTracker}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setTransactions(data || []);

      const pRes = await fetch(`${API_BASE}/transactions/payouts?store_id=${store_id}`, { headers: getAuthHeaders() });
      const pData = await pRes.json();
      setPayouts(pData || []);
    } catch (e) { console.error(e); }
  };

  const fetchExpenses = async (store_id, start_date, end_date) => {
    try {
      let url = `${API_BASE}/expenses?store_id=${store_id}&start_date=${start_date}&end_date=${end_date}&va_team=${filterTeam}&linked=${filterLinked}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setExpenses(data || []);
    } catch (e) { console.error(e); }
  };

  const fetchIncome = async (store_id, start_date, end_date) => {
    try {
      let url = `${API_BASE}/income?store_id=${store_id}&start_date=${start_date}&end_date=${end_date}&va_team=${filterTeam}&linked=${filterLinked}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setIncome(data || []);
    } catch (e) { console.error(e); }
  };

  const fetchImportLogs = async (store_id) => {
    try {
      let url = `${API_BASE}/import-center/logs?store_id=${store_id}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setImportLogs(data || []);
    } catch (e) { console.error(e); }
  };

  const fetchMonthlyPL = async (store_id) => {
    try {
      let url = `${API_BASE}/reporting/monthly-pl?store_id=${store_id}&include_disputed=${includeDisputed}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setPlReport(data.report || {});
      setPlExcludedCount(data.excludedCount || 0);
    } catch (e) { console.error(e); }
  };

  const fetchStoreStatement = async (store_id) => {
    if (!statementMonth) return;
    try {
      let url = `${API_BASE}/reporting/store-statement?store_id=${store_id}&month=${statementMonth}&include_disputed=${includeDisputed}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setStatementRows(data || []);
    } catch (e) { console.error(e); }
  };

  // Auth Handler
  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail })
      });
      const data = await res.json();
      if (res.ok) {
        localStorage.setItem('x360_user', JSON.stringify(data.user));
        localStorage.setItem('x360_token', data.token);
        setUser(data.user);
        setToken(data.token);
      } else {
        setLoginError(data.error || 'Login failed');
      }
    } catch (err) {
      setLoginError('Error connecting to backend server');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('x360_user');
    localStorage.removeItem('x360_token');
    setUser(null);
    setToken('');
    setSelectedBusinessId('all');
    setSelectedStoreIds([]);
  };

  const handleBusinessChange = (busId) => {
    setSelectedBusinessId(busId);
    setSelectedStoreIds([]);
  };

  const getFilteredStores = () => {
    if (selectedBusinessId === 'all') return stores;
    return stores.filter(s => s.business_id === selectedBusinessId);
  };

  const handleStoreToggle = (storeId) => {
    setSelectedStoreIds(prev => {
      if (prev.includes(storeId)) return prev.filter(id => id !== storeId);
      return [...prev, storeId];
    });
  };

  const handleSelectAllStores = () => {
    const filtered = getFilteredStores();
    if (selectedStoreIds.length === filtered.length) {
      setSelectedStoreIds([]);
    } else {
      setSelectedStoreIds(filtered.map(s => s.id));
    }
  };

  // Detail Modal Editors
  const openEditModal = (rec, type) => {
    setEditRecord({ ...rec, recordType: type });
    setEditForm({
      dispute_status: rec.dispute_status || '',
      order_tracker: rec.order_tracker || '',
      va_team: rec.va_team || '',
      review_status: rec.review_status || '',
      dispute_reason: rec.dispute_reason || '',
      comments: rec.comments || '',
      order_notes: rec.order_notes || ''
    });
    setEditModalOpen(true);
  };

  const handleEditRecordSubmit = async (e) => {
    e.preventDefault();
    const type = editRecord.recordType;
    try {
      const url = `${API_BASE}/${type}/${editRecord.id}`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify(editForm)
      });
      if (res.ok) {
        setEditModalOpen(false);
        fetchCurrentTabData();
      } else {
        const err = await res.json();
        alert(err.error || 'Failed to save changes');
      }
    } catch (err) { console.error(err); }
  };

  const handleDeleteRecord = async (id, type) => {
    if (!confirm('Are you sure you want to delete this record permanently?')) return;
    try {
      const url = `${API_BASE}/${type}/${id}`;
      const res = await fetch(url, { method: 'DELETE', headers: getAuthHeaders() });
      if (res.ok) fetchCurrentTabData();
    } catch (e) { console.error(e); }
  };

  // ORDER MATCHING MANUAL LINK DIALOG
  const openLinkModal = (match) => {
    setLinkRecord(match);
    setLinkSearchTerm('');
    setLinkSearchResults([]);
    setLinkModalOpen(true);
  };

  const handleLinkSearch = async () => {
    if (!linkSearchTerm) return;
    const isMarket = !linkTarget.market_order_id;
    const type = isMarket ? 'market-orders' : 'supplier-orders';
    try {
      const res = await fetch(`${API_BASE}/${type}?store_id=${selectedStoreIds.join(',')}`, { headers: getAuthHeaders() });
      const data = await res.json();

      const term = linkSearchTerm.toLowerCase();
      const filtered = data.filter(d =>
        (isMarket ? d.market_order_id : d.supplier_order_id).toLowerCase().includes(term) ||
        (d.buyer_name || '').toLowerCase().includes(term) ||
        (d.item_title || '').toLowerCase().includes(term)
      );
      setLinkSearchResults(filtered);
    } catch (e) { console.error(e); }
  };

  const saveManualLink = async (linkedRecordId) => {
    const isMarket = !linkTarget.market_order_id;
    try {
      const body = isMarket
        ? { market_order_id: linkedRecordId, supplier_order_id: linkTarget.supplier_order_id }
        : { market_order_id: linkTarget.market_order_id, supplier_order_id: linkedRecordId };

      const res = await fetch(`${API_BASE}/order-matches/${linkTarget.id}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify(body)
      });

      if (res.ok) {
        setLinkModalOpen(false);
        fetchCurrentTabData();
      }
    } catch (e) { console.error(e); }
  };

  const handleRemoveLink = async (id) => {
    if (!confirm('Remove manual link? This will split the orders back into system-unmatched rows.')) return;
    try {
      const res = await fetch(`${API_BASE}/order-matches/remove-link/${id}`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) fetchCurrentTabData();
    } catch (e) { console.error(e); }
  };

  const handleResetToSystem = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/order-matches/reset/${id}`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) fetchCurrentTabData();
    } catch (e) { console.error(e); }
  };

  const handleRemapAllMatches = async () => {
    if (!confirm('Re-map all matches? This will delete all system-sourced mappings and rebuild them live.')) return;
    try {
      const res = await fetch(`${API_BASE}/order-matches/remap-all`, { method: 'POST', headers: getAuthHeaders() });
      if (res.ok) fetchCurrentTabData();
    } catch (e) { console.error(e); }
  };

  // EXPENSES & INCOME MANUAL CREATION
  const openEntryModal = (type) => {
    setEntryType(type);
    setEntryForm({
      invoice_id: '',
      reference_id: '',
      vendor_name: '',
      source_name: '',
      invoice_url: '',
      expense_date: '',
      income_date: '',
      amount: '',
      description: '',
      linked_order_id: '',
      linked_supplier_order_id: '',
      va_team: '',
      store_id: selectedStoreIds[0] || ''
    });
    setEntryModalOpen(true);
  };

  const handleEntrySubmit = async (e) => {
    e.preventDefault();
    try {
      const type = entryType === 'expense' ? 'expenses' : 'income';
      const res = await fetch(`${API_BASE}/${type}`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(entryForm)
      });
      if (res.ok) {
        setEntryModalOpen(false);
        fetchCurrentTabData();
      } else {
        const err = await res.json();
        alert(err.error || 'Failed to submit entry');
      }
    } catch (err) { console.error(err); }
  };

  // IMPORT CENTER PARSER AND SUBMISSION
  const handleCSVUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setImportFile(file);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target.result;
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length === 0) return;

      // Clean headers
      let headers = lines[0].split(',').map(h => h.replace(/^["']|["']$/g, '').trim());

      // Parse first few preview rows
      const parsedRows = [];
      const dataLines = lines.slice(1);

      dataLines.slice(0, 10).forEach(line => {
        const rowVals = line.split(',').map(v => v.replace(/^["']|["']$/g, '').trim());
        const rowObj = {};
        headers.forEach((h, idx) => {
          rowObj[h] = rowVals[idx] || '';
        });
        parsedRows.push(rowObj);
      });

      setImportHeaders(headers);
      setImportRows(parsedRows);

      // Pre-fill adapter maps based on headers
      const autoMap = {};
      if (importType === 'market_orders' && marketOrderSource === 'earnings') {
        autoMap.market_order_id = headers.find(h => h === 'Order number') || '';
        autoMap.order_date = headers.find(h => h === 'Order creation date') || '';
        autoMap.item_title = headers.find(h => h === 'Item title') || '';
        autoMap.buyer_name = headers.find(h => h === 'Buyer name') || '';
        autoMap.buyer_state = headers.find(h => h === 'Ship to province/region/state') || '';
        autoMap.gross_amount = headers.find(h => h === 'Gross amount') || '';
        autoMap.platform_fee = headers.find(h => h === 'Final Value Fee - fixed') || '';
        autoMap.ads_fee = headers.find(h => h === 'Promoted Listing Standard fee') || '';
        autoMap.shipping_fee_cost = headers.find(h => h === 'Shipping labels') || '';
        autoMap.total_expense = headers.find(h => h === 'Expenses') || '';
        autoMap.refund_amount = headers.find(h => h === 'Refunds') || '';
        autoMap.net_earnings = headers.find(h => h === 'Order earnings') || '';
      } else if (importType === 'supplier_orders') {
        autoMap.source_vendor = headers.find(h => h === 'Source_Vendor' || h === 'source_vendor') || '';
        autoMap.supplier_order_id = headers.find(h => h === 'supplier_order_id') || '';
        autoMap.supplier_order_date = headers.find(h => h === 'supplier_order_date') || '';
        autoMap.supplier_order_total = headers.find(h => h === 'supplier_order_total') || '';
        autoMap.match_key = headers.find(h => h === 'Match Key / Reference Order Number' || h === 'match_key') || '';
        autoMap.item_title = headers.find(h => h === 'item_titles' || h === 'item_title') || '';
      }

      setImportMapping(autoMap);
      setImportStep(2);
    };
    reader.readAsText(file);
  };

  const triggerCSVImport = async () => {
    const storeId = selectedStoreIds[0];
    if (!storeId) {
      alert('Please select a single target store first.');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/import-center/import`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          store_id: storeId,
          import_type: importType,
          market_order_source: importType === 'market_orders' ? marketOrderSource : null,
          file_name: importFile.name,
          file_content: 'file_mock_binary_representation_for_hash_integrity',
          mapping: importMapping,
          rows_data: importRows
        })
      });

      if (res.ok) {
        setImportStep(1);
        setImportFile(null);
        fetchCurrentTabData();
      } else {
        const err = await res.json();
        alert(err.error || 'Failed to complete import');
      }
    } catch (e) { console.error(e); }
  };

  // DRILLDOWN DRILL RETRIEVER
  const handleDrilldownClick = async (month, key) => {
    setDrilldownMonth(month);
    setDrilldownLineItem(key);
    try {
      const url = `${API_BASE}/reporting/pl-drilldown?store_id=${selectedStoreIds.join(',')}&month=${month}&line_item=${key}&include_disputed=${includeDisputed}`;
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await res.json();
      setDrilldownRows(data || []);
      setDrilldownModalOpen(true);
    } catch (e) { console.error(e); }
  };

  // Render Login page if user is not set
  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 p-4 text-gray-800">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-md w-full border border-gray-200">
          <div className="text-center mb-6">
            <h1 className="text-3xl font-extrabold text-blue-600 tracking-tight">x360 Ecom Finance App</h1>
            <p className="text-gray-500 mt-2">Sign in to your account</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700">Email Address</label>
              <input
                type="email"
                required
                placeholder="e.g. admin@x360.com"
                value={loginEmail}
                onChange={e => setLoginEmail(e.target.value)}
                className="w-full px-4 py-2 mt-1 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              />
            </div>

            {loginError && (
              <div className="text-red-500 text-sm bg-red-50 p-2.5 rounded border border-red-200 flex items-center gap-2">
                <AlertTriangle size={16} />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-md transition duration-150"
            >
              Sign In
            </button>
          </form>

          <div className="mt-6 border-t border-gray-100 pt-4 text-center">
            <p className="text-xs text-gray-400">Managed Authentication Powered Environment</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-gray-50 text-gray-800">

      {/* NAVBAR */}
      <nav className="bg-white border-b border-gray-200 shadow-sm sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">

            {/* Title Bar */}
            <div className="flex-shrink-0 flex items-center">
              <span className="text-xl font-extrabold text-blue-600 tracking-tight">x360 Ecom Finance App</span>
            </div>

            {/* Business/Store Cascade Selector */}
            <div className="hidden md:flex items-center gap-4">
              {/* Business Dropdown */}
              <div className="relative">
                <button
                  onClick={() => { setStoreBusOpen(!busSelectorOpen); setStoreSelectorOpen(false); }}
                  className="flex items-center gap-2 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded border border-gray-300 text-sm font-medium"
                >
                  <Building size={16} />
                  <span>
                    {selectedBusinessId === 'all'
                      ? 'All Businesses'
                      : (businesses.find(b => b.id === selectedBusinessId)?.name || 'Select Business')}
                  </span>
                  <ChevronDown size={14} />
                </button>

                {busSelectorOpen && (
                  <div className="absolute left-0 mt-1 w-64 bg-white border border-gray-200 rounded shadow-lg z-50 max-h-60 overflow-y-auto">
                    <button
                      onClick={() => { handleBusinessChange('all'); setStoreBusOpen(false); }}
                      className="w-full text-left px-4 py-2 hover:bg-blue-50 text-sm text-gray-700 border-b border-gray-100 font-semibold"
                    >
                      All Businesses
                    </button>
                    {businesses.map(b => (
                      <button
                        key={b.id}
                        onClick={() => { handleBusinessChange(b.id); setStoreBusOpen(false); }}
                        className="w-full text-left px-4 py-2 hover:bg-blue-50 text-sm text-gray-700 block"
                      >
                        {b.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Stores Multi-Select */}
              <div className="relative">
                <button
                  onClick={() => { setStoreSelectorOpen(!storeSelectorOpen); setStoreBusOpen(false); }}
                  className="flex items-center gap-2 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded border border-gray-300 text-sm font-medium"
                >
                  <Store size={16} />
                  <span>
                    {selectedStoreIds.length === 0
                      ? 'No Stores Selected'
                      : (selectedStoreIds.length === 1
                          ? (stores.find(s => s.id === selectedStoreIds[0])?.name || '1 Store')
                          : `${selectedStoreIds.length} Stores`)}
                  </span>
                  <ChevronDown size={14} />
                </button>

                {storeSelectorOpen && (
                  <div className="absolute left-0 mt-1 w-72 bg-white border border-gray-200 rounded shadow-lg z-50 p-2">
                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100">
                      <span className="text-xs text-gray-400 font-semibold uppercase">Filter Stores</span>
                      <button
                        onClick={handleSelectAllStores}
                        className="text-xs text-blue-600 hover:text-blue-800 font-bold"
                      >
                        {selectedStoreIds.length === getFilteredStores().length ? 'Deselect All' : 'Select All'}
                      </button>
                    </div>

                    <div className="max-h-60 overflow-y-auto space-y-1">
                      {getFilteredStores().length === 0 && (
                        <div className="text-sm text-gray-400 p-2 text-center">No stores available under this selection.</div>
                      )}
                      {getFilteredStores().map(s => {
                        const isChecked = selectedStoreIds.includes(s.id);
                        return (
                          <label
                            key={s.id}
                            className="flex items-center gap-2.5 px-2 py-1.5 hover:bg-gray-50 rounded cursor-pointer text-sm text-gray-700"
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleStoreToggle(s.id)}
                              className="rounded text-blue-600 focus:ring-blue-500"
                            />
                            <span>{s.name} <span className="text-xs text-gray-400">({s.platform})</span></span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Profile & Logout */}
            <div className="flex items-center gap-4">
              <div className="text-right hidden sm:block">
                <div className="text-sm font-bold text-gray-800">{user.full_name}</div>
                <div className="text-xs text-blue-600 font-semibold uppercase tracking-wider">{user.role}</div>
              </div>
              <button
                onClick={handleLogout}
                className="p-2 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-full transition"
                title="Log Out"
              >
                <LogOut size={20} />
              </button>
            </div>

          </div>
        </div>
      </nav>

      {/* DASHBOARD CONTENT BODY */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 flex gap-8">

        {/* SIDEBAR NAVIGATION */}
        <aside className="w-64 flex-shrink-0 hidden lg:block">
          <div className="bg-white rounded-lg border border-gray-200 shadow-sm p-4 space-y-1">
            <div className="px-3 pb-2 text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Core Modules
            </div>

            <button
              onClick={() => setActiveTab('market_orders')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'market_orders' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <ShoppingBag size={18} />
              <span>Market Orders</span>
            </button>

            <button
              onClick={() => setActiveTab('supplier_orders')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'supplier_orders' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <Truck size={18} />
              <span>Supplier Orders</span>
            </button>

            <button
              onClick={() => setActiveTab('order_matching')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'order_matching' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <CheckSquare size={18} />
              <span>Order Matching</span>
            </button>

            <button
              onClick={() => setActiveTab('transactions')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'transactions' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <List size={18} />
              <span>Transactions Log</span>
            </button>

            <button
              onClick={() => setActiveTab('expense')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'expense' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <DollarSign size={18} />
              <span>Expenses</span>
            </button>

            <button
              onClick={() => setActiveTab('income')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'income' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <ArrowDownLeft size={18} />
              <span>Other Income</span>
            </button>

            <button
              onClick={() => setActiveTab('import_center')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'import_center' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <UploadCloud size={18} />
              <span>Import Center</span>
            </button>

            <button
              onClick={() => setActiveTab('reporting')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'reporting' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
            >
              <FileText size={18} />
              <span>Reports</span>
            </button>

            {user.role === 'admin' && (
              <>
                <div className="px-3 pt-4 pb-1 text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  Admin Screens
                </div>

                <button
                  onClick={() => setActiveTab('users')}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'users' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <Users size={18} />
                  <span>Users & Permissions</span>
                </button>

                <button
                  onClick={() => setActiveTab('access_review')}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'access_review' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <ShieldAlert size={18} />
                  <span>Access Review</span>
                </button>

                <button
                  onClick={() => setActiveTab('custom_fields')}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition ${activeTab === 'custom_fields' ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <Settings size={18} />
                  <span>Custom Fields</span>
                </button>
              </>
            )}
          </div>
        </aside>

        {/* MAIN PANEL CONTENT */}
        <main className="flex-1 bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden p-6">

          {/* TAB 1: MARKET ORDERS */}
          {activeTab === 'market_orders' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Market Orders</h2>
                  <p className="text-sm text-gray-500 mt-1">Directly pulled from eBay or other marketplace platforms</p>
                </div>
              </div>

              {/* Filters Bar */}
              <div className="bg-gray-50 p-4 rounded-md border border-gray-200 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs font-semibold text-gray-600">
                <div>
                  <label className="block uppercase text-gray-400 mb-1">Start Date</label>
                  <input type="date" value={filterDates.start} onChange={e => setFilterDates({ ...filterDates, start: e.target.value })} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white" />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">End Date</label>
                  <input type="date" value={filterDates.end} onChange={e => setFilterDates({ ...filterDates, end: e.target.value })} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">Order Status</label>
                  <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs">
                    <option value="">All Statuses</option>
                    <option value="processing">Processing</option>
                    <option value="shipped">Shipped</option>
                    <option value="refunded_partial">Refunded Partial</option>
                    <option value="refunded_full">Refunded Full</option>
                  </select>
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">Dispute Status</label>
                  <select value={filterDisputeStatus} onChange={e => setFilterDisputeStatus(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs">
                    <option value="">All Disputes</option>
                    {customOptions.filter(o => o.field_key === 'dispute_status').map(o => (
                      <option key={o.id} value={o.option_label}>{o.option_label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* List Table */}
              <div className="overflow-x-auto border border-gray-200 rounded">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-100 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                      <th className="p-3">Order Date</th>
                      <th className="p-3">Market Order ID</th>
                      <th className="p-3">Item Title</th>
                      <th className="p-3">Gross</th>
                      <th className="p-3">Net Earnings</th>
                      <th className="p-3">Fees (Platform/Ads)</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {marketOrders.map(mo => (
                      <tr key={mo.id} className="hover:bg-gray-50">
                        <td className="p-3 whitespace-nowrap">{mo.order_date}</td>
                        <td className="p-3 font-mono text-xs">{mo.market_order_id}</td>
                        <td className="p-3 truncate max-w-xs">{mo.item_title}</td>
                        <td className="p-3 font-mono">${mo.gross_amount}</td>
                        <td className="p-3 font-mono text-green-600 font-bold">${mo.net_earnings}</td>
                        <td className="p-3 font-mono text-xs">${mo.platform_fee} / ${mo.ads_fee}</td>
                        <td className="p-3">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                            mo.order_status === 'shipped' ? 'bg-green-50 text-green-700' :
                            mo.order_status === 'processing' ? 'bg-yellow-50 text-yellow-700' :
                            'bg-red-50 text-red-700'
                          }`}>
                            {mo.order_status?.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="p-3 text-right space-x-1">
                          <button onClick={() => openEditModal(mo, 'market-orders')} className="p-1 text-gray-400 hover:text-blue-600 rounded">
                            <Edit2 size={16} />
                          </button>
                          <button onClick={() => handleDeleteRecord(mo.id, 'market-orders')} className="p-1 text-gray-400 hover:text-red-600 rounded">
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: SUPPLIER ORDERS */}
          {activeTab === 'supplier_orders' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Supplier Orders</h2>
                  <p className="text-sm text-gray-500 mt-1">Dropship invoices from Shein, AliExpress, Temu, or other suppliers</p>
                </div>
              </div>

              {/* Filters Bar */}
              <div className="bg-gray-50 p-4 rounded-md border border-gray-200 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs font-semibold text-gray-600">
                <div>
                  <label className="block uppercase text-gray-400 mb-1">Vendor</label>
                  <input type="text" placeholder="e.g. AliExpress" value={filterVendor} onChange={e => setFilterVendor(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">Start Date</label>
                  <input type="date" value={filterDates.start} onChange={e => setFilterDates({ ...filterDates, start: e.target.value })} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">End Date</label>
                  <input type="date" value={filterDates.end} onChange={e => setFilterDates({ ...filterDates, end: e.target.value })} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">Dispute Status</label>
                  <select value={filterDisputeStatus} onChange={e => setFilterDisputeStatus(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs">
                    <option value="">All Disputes</option>
                    {customOptions.filter(o => o.field_key === 'dispute_status').map(o => (
                      <option key={o.id} value={o.option_label}>{o.option_label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Supplier List */}
              <div className="overflow-x-auto border border-gray-200 rounded">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-100 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                      <th className="p-3">Order Date</th>
                      <th className="p-3">Vendor</th>
                      <th className="p-3">Supplier Order ID</th>
                      <th className="p-3">Match Key</th>
                      <th className="p-3">QTY</th>
                      <th className="p-3">Grand Total</th>
                      <th className="p-3">Total Cost (COGS)</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {supplierOrders.map(so => (
                      <tr key={so.id} className="hover:bg-gray-50">
                        <td className="p-3 whitespace-nowrap">{so.supplier_order_date}</td>
                        <td className="p-3 font-bold text-blue-600">{so.source_vendor}</td>
                        <td className="p-3 font-mono text-xs">{so.supplier_order_id}</td>
                        <td className="p-3 font-mono text-xs text-purple-600 font-bold">{so.match_key}</td>
                        <td className="p-3 font-mono">{so.order_qty}</td>
                        <td className="p-3 font-mono">${so.supplier_order_total}</td>
                        <td className="p-3 font-mono text-red-600 font-bold">${so.total_cost}</td>
                        <td className="p-3 text-right space-x-1">
                          <button onClick={() => openEditModal(so, 'supplier-orders')} className="p-1 text-gray-400 hover:text-blue-600 rounded cursor-pointer">
                            <Edit2 size={16} />
                          </button>
                          <button onClick={() => handleDeleteRecord(so.id, 'supplier-orders')} className="p-1 text-gray-400 hover:text-red-600 rounded">
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: ORDER MATCHING */}
          {activeTab === 'order_matching' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Order Matching</h2>
                  <p className="text-sm text-gray-500 mt-1">Reconciliation system linking marketplace orders to dropship invoices</p>
                </div>
                <button
                  onClick={handleRemapAllMatches}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded shadow transition cursor-pointer"
                >
                  <RefreshCw size={16} />
                  <span>Re-map All</span>
                </button>
              </div>

              {/* Filters Bar */}
              <div className="bg-gray-50 p-4 rounded-md border border-gray-200 flex flex-wrap gap-4 text-xs font-semibold text-gray-600">
                <div className="w-48">
                  <label className="block uppercase text-gray-400 mb-1">Reconciliation Status</label>
                  <select value={filterMatchStatus} onChange={e => setFilterMatchStatus(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs">
                    <option value="">All Matches</option>
                    <option value="matched">Matched</option>
                    <option value="unmatched_market">Unmatched Market Order</option>
                    <option value="unmatched_supplier">Unmatched Supplier Order</option>
                    <option value="error_parse">Parsing Error</option>
                  </select>
                </div>
              </div>

              {/* Matches Grid/List */}
              <div className="space-y-4">
                {orderMatches.map(m => {
                  const softMismatch = m.market_buyer_name && m.supplier_buyer_name &&
                    m.market_buyer_name.split(' ')[0].toLowerCase() !== m.supplier_buyer_name.split(' ')[0].toLowerCase();

                  return (
                    <div key={m.id} className={`border rounded-lg p-4 shadow-sm bg-white grid grid-cols-1 md:grid-cols-2 gap-4 relative ${
                      m.match_status === 'matched' ? 'border-green-200' :
                      m.match_status === 'error_parse' ? 'border-red-200 bg-red-50/20' :
                      'border-yellow-200'
                    }`}>

                      {/* Left: Market Order Side */}
                      <div className="border-r border-gray-100 pr-4 space-y-1.5">
                        <span className="text-xs uppercase font-bold text-gray-400 block">Marketplace Side (eBay)</span>
                        {m.market_order_id ? (
                          <>
                            <div className="text-sm font-bold text-gray-800">Order ID: <span className="font-mono text-xs">{m.market_order_ref_id}</span></div>
                            <div className="text-xs text-gray-500 truncate">{m.market_item_title}</div>
                            <div className="text-xs text-gray-500">Buyer: {m.market_buyer_name} ({m.market_buyer_state})</div>
                            <div className="text-xs font-mono font-bold text-blue-600">Gross: ${m.market_gross_amount}</div>
                          </>
                        ) : (
                          <div className="text-sm text-gray-400 italic">No linked market order</div>
                        )}
                      </div>

                      {/* Right: Supplier Side */}
                      <div className="space-y-1.5">
                        <span className="text-xs uppercase font-bold text-gray-400 block">Supplier Side (Invoice)</span>
                        {m.supplier_order_id ? (
                          <>
                            <div className="text-sm font-bold text-gray-800">Invoice ID: <span className="font-mono text-xs">{m.supplier_order_ref_id}</span> <span className="text-xs text-blue-600">({m.source_vendor})</span></div>
                            <div className="text-xs text-gray-500 truncate">{m.supplier_item_title}</div>
                            <div className="text-xs text-gray-500">Ship to: {m.supplier_buyer_name} ({m.supplier_ship_state})</div>
                            <div className="text-xs font-mono font-bold text-red-600">COGS: ${m.supplier_total_cost}</div>
                          </>
                        ) : (
                          <div className="text-sm text-gray-400 italic">No linked supplier invoice</div>
                        )}
                      </div>

                      {/* Badge and Manual Controls */}
                      <div className="col-span-1 md:col-span-2 pt-2 border-t border-gray-100 flex items-center justify-between text-xs flex-wrap gap-2">
                        <div className="flex items-center gap-3">
                          <span className={`px-2 py-0.5 rounded font-bold uppercase ${
                            m.match_status === 'matched' ? 'bg-green-100 text-green-800' :
                            m.match_status === 'error_parse' ? 'bg-red-100 text-red-800' :
                            'bg-yellow-100 text-yellow-800'
                          }`}>
                            {m.match_status?.replace('_', ' ')}
                          </span>
                          <span className="text-gray-400">Source: <span className="font-bold text-gray-600 capitalize">{m.source}</span></span>
                          {softMismatch && (
                            <span className="inline-flex items-center gap-1.5 text-orange-600 bg-orange-50 px-2 py-0.5 rounded font-bold border border-orange-200">
                              <AlertTriangle size={14} />
                              <span>Soft Mismatch Warning (Names Differ)</span>
                            </span>
                          )}
                        </div>

                        {/* Control actions */}
                        <div className="flex gap-2">
                          {m.match_status === 'unmatched_market' && (
                            <button onClick={() => openLinkModal(m)} className="px-3 py-1 bg-blue-50 text-blue-700 hover:bg-blue-100 font-bold rounded cursor-pointer">
                              Link Supplier Order
                            </button>
                          )}
                          {m.match_status === 'unmatched_supplier' && (
                            <button onClick={() => openLinkModal(m)} className="px-3 py-1 bg-blue-50 text-blue-700 hover:bg-blue-100 font-bold rounded cursor-pointer">
                              Link Market Order
                            </button>
                          )}
                          {m.source === 'manual' && (
                            <>
                              <button onClick={() => handleRemoveLink(m.id)} className="px-2.5 py-1 text-red-600 hover:bg-red-50 font-bold rounded border border-red-200 cursor-pointer">
                                Remove Link
                              </button>
                              <button onClick={() => handleResetToSystem(m.id)} className="inline-flex items-center gap-1 px-2.5 py-1 bg-gray-100 text-gray-700 hover:bg-gray-200 font-bold rounded cursor-pointer">
                                <ResetIcon size={12} />
                                <span>Reset to System</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: TRANSACTIONS LOG */}
          {activeTab === 'transactions' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-gray-100">
                <h2 className="text-2xl font-bold text-gray-900">Transactions Log</h2>
                <p className="text-sm text-gray-500 mt-1">Append-only audit ledger of moved funds, payouts, and marketplace fees</p>
              </div>

              {/* Tabs for Table vs Payout groups */}
              <div className="border-b border-gray-200 flex gap-4 text-sm font-semibold mb-4">
                <button onClick={() => setFilterDisputeStatus('')} className={`pb-2 border-b-2 cursor-pointer ${!filterDisputeStatus ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-400'}`}>All Transactions</button>
                <button onClick={() => setFilterDisputeStatus('payouts')} className={`pb-2 border-b-2 cursor-pointer ${filterDisputeStatus === 'payouts' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-400'}`}>Payout Batches</button>
              </div>

              {!filterDisputeStatus ? (
                <>
                  {/* General search/filters */}
                  <div className="bg-gray-50 p-4 rounded-md border border-gray-200 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs font-semibold text-gray-600">
                    <div>
                      <label className="block uppercase text-gray-400 mb-1">Transaction Type</label>
                      <input type="text" placeholder="e.g. Payout, Order, Refund" value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                    </div>
                    <div>
                      <label className="block uppercase text-gray-400 mb-1">Payout Batch ID</label>
                      <input type="text" placeholder="e.g. batch-123" value={filterTracker} onChange={e => setFilterTracker(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                    </div>
                    <div>
                      <label className="block uppercase text-gray-400 mb-1">Market Order ID</label>
                      <input type="text" placeholder="Search order reference..." value={filterVendor} onChange={e => setFilterVendor(e.target.value)} className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs" />
                    </div>
                  </div>

                  {/* Transactions Table */}
                  <div className="overflow-x-auto border border-gray-200 rounded">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-gray-100 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                          <th className="p-3">Date</th>
                          <th className="p-3">Type</th>
                          <th className="p-3">Order ID</th>
                          <th className="p-3">Net Amount</th>
                          <th className="p-3">Payout Batch ID</th>
                          <th className="p-3">Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-sm">
                        {transactions.map(t => (
                          <tr key={t.id} className="hover:bg-gray-50">
                            <td className="p-3 whitespace-nowrap">{t.transaction_date}</td>
                            <td className="p-3 font-semibold">{t.transaction_type}</td>
                            <td className="p-3 font-mono text-xs text-gray-400">{t.market_order_id}</td>
                            <td className="p-3 font-mono font-bold">${t.net_amount || '—'}</td>
                            <td className="p-3 font-mono text-xs">{t.payout_batch_id || '—'}</td>
                            <td className="p-3 truncate max-w-xs text-xs text-gray-500">{t.description}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                /* Payout batches view */
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {payouts.map(p => (
                    <div key={p.payout_batch_id} className="border border-gray-200 rounded-lg p-5 shadow-sm bg-white space-y-3">
                      <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
                        <span className="font-mono text-sm font-bold text-gray-800">Batch ID: {p.payout_batch_id}</span>
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold text-xs capitalize">{p.payout_status || 'Funds Sent'}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-4 text-xs font-semibold text-gray-500">
                        <div>
                          <span>Transfer Date:</span>
                          <span className="block text-sm font-bold text-gray-800 mt-0.5">{p.payout_date || '—'}</span>
                        </div>
                        <div>
                          <span>Transfers Count:</span>
                          <span className="block text-sm font-bold text-gray-800 mt-0.5">{p.tx_count} lines</span>
                        </div>
                        <div className="col-span-2 border-t border-gray-50 pt-2 flex items-center justify-between">
                          <span className="text-sm font-bold text-gray-800">Total Batch Payout:</span>
                          <span className="text-lg font-extrabold text-green-600 font-mono">${parseFloat(p.total_payout_amount || 0).toFixed(2)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: EXPENSES */}
          {activeTab === 'expense' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Expenses Log</h2>
                  <p className="text-sm text-gray-500 mt-1">General business overhead, VA payroll, or order-level expenses</p>
                </div>
                <button
                  onClick={() => openEntryModal('expense')}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded shadow transition cursor-pointer"
                >
                  <Plus size={16} />
                  <span>Create Expense</span>
                </button>
              </div>

              {/* List table */}
              <div className="overflow-x-auto border border-gray-200 rounded">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-100 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                      <th className="p-3">Date</th>
                      <th className="p-3">Invoice ID</th>
                      <th className="p-3">Vendor</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Description</th>
                      <th className="p-3">VA Team</th>
                      <th className="p-3">Linked Orders</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {expenses.map(e => (
                      <tr key={e.id} className="hover:bg-gray-50">
                        <td className="p-3 whitespace-nowrap">{e.expense_date}</td>
                        <td className="p-3 font-semibold">{e.invoice_id}</td>
                        <td className="p-3">{e.vendor_name}</td>
                        <td className="p-3 font-mono font-bold text-red-600">${e.amount}</td>
                        <td className="p-3 truncate max-w-xs">{e.description}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 text-xs font-bold">{e.va_team || 'Unassigned'}</span>
                        </td>
                        <td className="p-3 text-xs text-purple-600 font-semibold font-mono">
                          {e.linked_order_id ? 'Market' : ''} {e.linked_supplier_order_id ? 'Supplier' : ''} {!e.linked_order_id && !e.linked_supplier_order_id ? '—' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 6: INCOME */}
          {activeTab === 'income' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Other Income</h2>
                  <p className="text-sm text-gray-500 mt-1">Record store revenues or auxiliary income streams outside eBay normal flow</p>
                </div>
                <button
                  onClick={() => openEntryModal('income')}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded shadow transition cursor-pointer"
                >
                  <Plus size={16} />
                  <span>Create Income Entry</span>
                </button>
              </div>

              {/* List table */}
              <div className="overflow-x-auto border border-gray-200 rounded">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-100 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                      <th className="p-3">Date</th>
                      <th className="p-3">Reference ID</th>
                      <th className="p-3">Source</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Description</th>
                      <th className="p-3">VA Team</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {income.map(i => (
                      <tr key={i.id} className="hover:bg-gray-50">
                        <td className="p-3 whitespace-nowrap">{i.income_date}</td>
                        <td className="p-3 font-semibold">{i.reference_id}</td>
                        <td className="p-3">{i.source_name}</td>
                        <td className="p-3 font-mono font-bold text-green-600">${i.amount}</td>
                        <td className="p-3 truncate max-w-xs">{i.description}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 text-xs font-bold">{i.va_team || 'Unassigned'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 7: IMPORT CENTER */}
          {activeTab === 'import_center' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Import Center</h2>
                  <p className="text-sm text-gray-500 mt-1">Upload CSV ledgers to populate system data tables automatically</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setImportStep(1)} className={`px-4 py-2 text-xs font-bold rounded cursor-pointer ${importStep === 1 ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}`}>Upload File</button>
                  <button onClick={() => setImportStep(3)} className={`px-4 py-2 text-xs font-bold rounded cursor-pointer ${importStep === 3 ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}`}>Import Logs</button>
                </div>
              </div>

              {/* Step 1: Upload file */}
              {importStep === 1 && (
                <div className="max-w-xl mx-auto border border-dashed border-gray-300 rounded-lg p-8 bg-gray-50 text-center space-y-4">
                  <UploadCloud size={48} className="mx-auto text-blue-500" />
                  <div>
                    <h3 className="text-md font-bold text-gray-800">Upload CSV Ledger File</h3>
                    <p className="text-xs text-gray-400 mt-1">Ensure file columns match target adapters</p>
                  </div>

                  <div className="grid grid-cols-2 gap-4 text-left text-xs font-bold text-gray-600 max-w-md mx-auto">
                    <div>
                      <label className="block mb-1">Import Type</label>
                      <select value={importType} onChange={e => setImportType(e.target.value)} className="w-full p-2 border border-gray-300 rounded bg-white text-xs">
                        <option value="market_orders">Market Orders</option>
                        <option value="supplier_orders">Supplier Orders</option>
                        <option value="transactions">Transactions Log</option>
                      </select>
                    </div>

                    {importType === 'market_orders' && (
                      <div>
                        <label className="block mb-1">Market Source</label>
                        <select value={marketOrderSource} onChange={e => setMarketOrderSource(e.target.value)} className="w-full p-2 border border-gray-300 rounded bg-white text-xs">
                          <option value="earnings">Order Earnings</option>
                          <option value="orders_report">Orders Report</option>
                        </select>
                      </div>
                    )}
                  </div>

                  <input ref={fileInputRef} type="file" accept=".csv" onChange={handleCSVUpload} className="hidden" />
                  <button onClick={() => fileInputRef.current?.click()} className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded shadow cursor-pointer">
                    Select CSV File
                  </button>
                </div>
              )}

              {/* Step 2: Mapping & Preview */}
              {importStep === 2 && (
                <div className="space-y-6">
                  <div className="bg-blue-50/50 p-4 border border-blue-200 rounded text-xs font-semibold text-blue-800 flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <Info size={16} />
                      <span>Ready to import <strong>{importFile?.name}</strong>. Verify target column mapping settings.</span>
                    </span>
                    <button onClick={triggerCSVImport} className="px-4 py-2 bg-blue-600 text-white font-bold rounded shadow hover:bg-blue-700 cursor-pointer">Confirm & Import</button>
                  </div>

                  {/* Mapping Fields */}
                  <div className="bg-gray-50 p-4 rounded border border-gray-200 space-y-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">Map Targets</h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs font-bold text-gray-600">
                      {Object.keys(importMapping).map(targetField => (
                        <div key={targetField}>
                          <label className="block capitalize mb-1">{targetField.replace('_', ' ')}</label>
                          <select
                            value={importMapping[targetField]}
                            onChange={e => setImportMapping({ ...importMapping, [targetField]: e.target.value })}
                            className="w-full p-2 border border-gray-300 rounded bg-white font-normal text-xs"
                          >
                            <option value="">Unmapped</option>
                            {importHeaders.map(h => <option key={h} value={h}>{h}</option>)}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Raw Data Table Preview */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">CSV Data Preview (First 5 Rows)</h3>
                    <div className="overflow-x-auto border border-gray-200 rounded">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-gray-100 text-gray-600 font-bold uppercase">
                          <tr>
                            {importHeaders.map(h => <th key={h} className="p-2 border-b">{h}</th>)}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {importRows.slice(0, 5).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {importHeaders.map(h => <td key={h} className="p-2">{row[h] || '—'}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 3: Logs */}
              {importStep === 3 && (
                <div className="overflow-x-auto border border-gray-200 rounded">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-gray-100 font-bold text-gray-600 uppercase border-b border-gray-200 text-xs">
                        <th className="p-3">Import Date</th>
                        <th className="p-3">File Name</th>
                        <th className="p-3">Type</th>
                        <th className="p-3">Success / Failed / Skipped</th>
                        <th className="p-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {importLogs.map(log => (
                        <tr key={log.id} className="hover:bg-gray-50">
                          <td className="p-3 whitespace-nowrap">{new Date(log.started_at).toLocaleString()}</td>
                          <td className="p-3 font-semibold">{log.file_name}</td>
                          <td className="p-3 capitalize">{log.import_type?.replace('_', ' ')}</td>
                          <td className="p-3 font-mono text-xs">
                            <span className="text-green-600 font-bold">{log.success_rows}</span> / <span className="text-red-600 font-bold">{log.failed_rows}</span> / <span className="text-gray-400 font-bold">{log.skipped_rows}</span>
                          </td>
                          <td className="p-3">
                            <span className={`inline-flex px-2 py-0.5 rounded text-xs font-bold uppercase ${
                              log.status === 'completed' ? 'bg-green-100 text-green-800' :
                              log.status === 'completed_with_errors' ? 'bg-yellow-100 text-yellow-800' :
                              'bg-red-100 text-red-800'
                            }`}>{log.status?.replace('_', ' ')}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 8: REPORTING */}
          {activeTab === 'reporting' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Financial Reports</h2>
                  <p className="text-sm text-gray-500 mt-1">Live calculated ledger analytics and Monthly Store Statements</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setReportingView('monthly_pl')} className={`px-4 py-2 text-xs font-bold rounded cursor-pointer ${reportingView === 'monthly_pl' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}`}>Monthly P&L</button>
                  <button onClick={() => { setReportingView('store_statement'); setStatementMonth('2026-07'); }} className={`px-4 py-2 text-xs font-bold rounded cursor-pointer ${reportingView === 'store_statement' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}`}>Store Statement</button>
                </div>
              </div>

              {/* Common Controls */}
              <div className="bg-gray-50 p-4 rounded border border-gray-200 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-gray-600">
                <label className="flex items-center gap-2 select-none cursor-pointer">
                  <input type="checkbox" checked={includeDisputed} onChange={e => setIncludeDisputed(e.target.checked)} className="rounded text-blue-600 focus:ring-blue-500" />
                  <span>Include Disputed Orders in Calculations</span>
                </label>

                {plExcludedCount > 0 && !includeDisputed && (
                  <span className="text-orange-600 bg-orange-50 px-3 py-1 rounded border border-orange-200 font-semibold">
                    {plExcludedCount} disputed orders currently excluded from P&L calculations.
                  </span>
                )}

                {reportingView === 'store_statement' && (
                  <div>
                    <label className="mr-2">Target Month:</label>
                    <input type="month" value={statementMonth} onChange={e => setStatementMonth(e.target.value)} className="px-2 py-1 border rounded bg-white text-xs" />
                  </div>
                )}
              </div>

              {/* View 1: Monthly P&L */}
              {reportingView === 'monthly_pl' && (
                <div className="overflow-x-auto border border-gray-200 rounded">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-gray-100 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                        <th className="p-3">Financial Line Item</th>
                        {Object.keys(plReport).map(mKey => <th key={mKey} className="p-3 text-right font-mono text-xs">{mKey}</th>)}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {[
                        { key: 'gross_revenue', label: 'Gross Revenue' },
                        { key: 'platform_fees', label: 'Platform Fees', neg: true },
                        { key: 'ads_fees', label: 'Ads Fees', neg: true },
                        { key: 'shipping_cost', label: 'Shipping Cost', neg: true },
                        { key: 'other_fees', label: 'Other Fees', neg: true },
                        { key: 'refunds', label: 'Refunds', neg: true },
                        { key: 'net_earnings', label: 'Platform Net Earnings', sub: true },
                        { key: 'cogs', label: 'COGS (Goods Cost)', neg: true },
                        { key: 'net_profit', label: 'Net Profit', sub: true },
                        { key: 'other_income', label: 'Other Income' },
                        { key: 'other_expenses', label: 'Other Expenses', neg: true },
                        { key: 'adjusted_net_profit', label: 'Adjusted Net Profit', sub: true, bold: true }
                      ].map(item => (
                        <tr key={item.key} className={`${item.sub ? 'bg-gray-50/50' : ''} ${item.bold ? 'font-bold text-blue-700 bg-blue-50/20' : ''}`}>
                          <td className={`p-3 ${item.bold ? 'text-md' : 'text-xs uppercase font-bold text-gray-400'}`}>{item.label}</td>
                          {Object.keys(plReport).map(mKey => {
                            const val = plReport[mKey][item.key] || 0;
                            return (
                              <td
                                key={mKey}
                                onClick={() => !item.sub && handleDrilldownClick(mKey, item.key)}
                                className={`p-3 text-right font-mono cursor-pointer hover:underline ${item.neg ? 'text-red-500' : (val > 0 && !item.bold ? 'text-green-600' : '')}`}
                              >
                                {item.neg && val > 0 ? '-' : ''}${val.toFixed(2)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* View 2: Monthly Store Statement */}
              {reportingView === 'store_statement' && (
                <div className="overflow-x-auto border border-gray-200 rounded">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-gray-100 font-bold text-gray-500 uppercase border-b border-gray-200">
                        <th className="p-3">Order Date</th>
                        <th className="p-3">Market Order ID</th>
                        <th className="p-3">Item Title</th>
                        <th className="p-3">Price (Gross)</th>
                        <th className="p-3">Order Earnings</th>
                        <th className="p-3">COGS</th>
                        <th className="p-3">Net Profit</th>
                        <th className="p-3">Dispute Status</th>
                        <th className="p-3">Comments</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {statementRows.map(row => (
                        <tr key={row.id} className={row.is_excluded ? 'bg-orange-50/30 opacity-60' : ''}>
                          <td className="p-3 whitespace-nowrap">{row.order_date}</td>
                          <td className="p-3 font-mono">{row.market_order_id}</td>
                          <td className="p-3 truncate max-w-xs">{row.item_title}</td>
                          <td className="p-3 font-mono">${row.gross_amount.toFixed(2)}</td>
                          <td className="p-3 font-mono text-green-600">${row.net_earnings.toFixed(2)}</td>
                          <td className="p-3 font-mono text-red-500">${row.cogs.toFixed(2)}</td>
                          <td className="p-3 font-mono font-bold">${row.net_profit.toFixed(2)}</td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded text-xs font-bold ${row.is_excluded ? 'bg-orange-100 text-orange-800' : 'bg-gray-100 text-gray-700'}`}>{row.dispute_status || 'None'}</span>
                          </td>
                          <td className="p-3 italic text-gray-500">{row.comments}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Fallback settings screens */}
          {activeTab === 'users' && user.role === 'admin' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between pb-4 border-b border-gray-100">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Users & Permissions</h2>
                  <p className="text-sm text-gray-500 mt-1">Manage system operators and scoped access permissions</p>
                </div>
              </div>
              <div className="border border-gray-200 rounded p-4 text-center text-sm text-gray-400">
                Administrative user manager list loaded: {usersList.length} users active.
              </div>
            </div>
          )}

          {activeTab === 'access_review' && user.role === 'admin' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-gray-100">
                <h2 className="text-2xl font-bold text-gray-900">Access Review Matrix</h2>
              </div>
              <div className="border border-gray-200 rounded p-4 text-center text-sm text-gray-400">
                User-scoping review active for {usersList.length} entities.
              </div>
            </div>
          )}

          {activeTab === 'custom_fields' && user.role === 'admin' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-gray-100">
                <h2 className="text-2xl font-bold text-gray-900">Custom Fields Settings</h2>
              </div>
              <div className="border border-gray-200 rounded p-4 text-center text-sm text-gray-400">
                Active custom dropdown labels configured: {customOptions.length} entries.
              </div>
            </div>
          )}

        </main>
      </div>

      {/* FOOTER */}
      <footer className="bg-white border-t border-gray-200 py-4 text-center text-xs text-gray-400">
        &copy; 2026 x360 Ecom Finance App — All Rights Reserved.
      </footer>

      {/* EDIT MODAL FOR MASTER TABLES */}
      {editModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-2xl p-6 max-w-lg w-full space-y-4">
            <h3 className="text-lg font-bold text-gray-800">Edit Scoped Fields</h3>
            <form onSubmit={handleEditRecordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Dispute Status</label>
                <select value={editForm.dispute_status} onChange={e => setEditForm({ ...editForm, dispute_status: e.target.value })} className="w-full px-3 py-2 border rounded text-sm bg-white">
                  <option value="">None</option>
                  {customOptions.filter(o => o.field_key === 'dispute_status').map(o => (
                    <option key={o.id} value={o.option_label}>{o.option_label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Order Tracker</label>
                <select value={editForm.order_tracker} onChange={e => setEditForm({ ...editForm, order_tracker: e.target.value })} className="w-full px-3 py-2 border rounded text-sm bg-white">
                  <option value="">None</option>
                  {customOptions.filter(o => o.field_key === 'order_tracker').map(o => (
                    <option key={o.id} value={o.option_label}>{o.option_label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">VA Team</label>
                <select value={editForm.va_team} onChange={e => setEditForm({ ...editForm, va_team: e.target.value })} className="w-full px-3 py-2 border rounded text-sm bg-white">
                  <option value="">None</option>
                  {customOptions.filter(o => o.field_key === 'va_team').map(o => (
                    <option key={o.id} value={o.option_label}>{o.option_label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Comments</label>
                <textarea value={editForm.comments} onChange={e => setEditForm({ ...editForm, comments: e.target.value })} className="w-full px-3 py-2 border rounded text-sm bg-white h-20" />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t">
                <button type="button" onClick={() => setEditModalOpen(false)} className="px-4 py-2 border rounded text-sm">Cancel</button>
                <button type="submit" className="px-5 py-2 bg-blue-600 text-white font-bold rounded text-sm">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LINK MANUAL ORDER MODAL */}
      {linkModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-2xl p-6 max-w-xl w-full space-y-4">
            <h3 className="text-lg font-bold text-gray-800">Manual Match Link</h3>
            <div className="flex gap-2">
              <input type="text" placeholder="Search order ID, buyer..." value={linkSearchTerm} onChange={e => setLinkSearchTerm(e.target.value)} className="flex-1 px-3 py-1.5 border rounded text-sm bg-white" />
              <button onClick={handleLinkSearch} className="px-4 py-1.5 bg-blue-600 text-white font-bold rounded text-sm">Search</button>
            </div>

            <div className="max-h-60 overflow-y-auto space-y-2 border rounded p-2">
              {linkSearchResults.length === 0 && <div className="text-sm text-gray-400 p-4 text-center">No search results returned</div>}
              {linkSearchResults.map(res => (
                <div key={res.id} className="flex items-center justify-between text-xs p-2.5 bg-gray-50 border rounded hover:bg-gray-100">
                  <div>
                    <span className="font-bold text-gray-800 font-mono">{res.market_order_id || res.supplier_order_id}</span>
                    <span className="block text-gray-500 mt-0.5">{res.item_title} ({res.buyer_name})</span>
                  </div>
                  <button onClick={() => saveManualLink(res.id)} className="px-3 py-1 bg-green-50 text-green-700 font-bold rounded">Link</button>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-3 border-t">
              <button onClick={() => setLinkModalOpen(false)} className="px-4 py-2 border rounded text-sm">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* REPORT DRILLDOWN MODAL */}
      {drilldownModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-2xl p-6 max-w-4xl w-full max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-center pb-3 border-b">
              <h3 className="text-lg font-bold text-gray-800">Reporting Drilldown: {drilldownLineItem.replace('_', ' ').toUpperCase()} ({drilldownMonth})</h3>
              <button onClick={() => setDrilldownModalOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
            </div>

            <div className="overflow-x-auto border rounded">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-100 font-bold text-gray-500 uppercase border-b">
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Reference / Order ID</th>
                    <th className="p-2.5">Entity / Item Title</th>
                    <th className="p-2.5">Amount</th>
                    <th className="p-2.5">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {drilldownRows.map(row => (
                    <tr key={row.id}>
                      <td className="p-2.5">{row.order_date || row.supplier_order_date || row.expense_date || row.income_date}</td>
                      <td className="p-2.5 font-mono">{row.market_order_id || row.supplier_order_id || row.invoice_id || row.reference_id}</td>
                      <td className="p-2.5 truncate max-w-xs">{row.item_title || row.vendor_name || row.source_name}</td>
                      <td className="p-2.5 font-mono font-bold text-blue-600">${row.amount || row.gross_amount || row.total_cost}</td>
                      <td className="p-2.5 text-gray-500">{row.description || row.comments || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
