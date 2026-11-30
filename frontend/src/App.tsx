import { useState, useEffect, useMemo } from 'react';
import { 
  Activity, 
  Search, 
  Bell, 
  Layers, 
  CheckCircle2, 
  Zap, 
  Play, 
  RefreshCw, 
  Send, 
  Key, 
  Plus, 
  Trash2, 
  X, 
  AlertTriangle,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Database,
  ExternalLink,
  FileSpreadsheet,
  UploadCloud,
  Check
} from 'lucide-react';
import * as XLSX from 'xlsx';
import './index.css';

interface DatabaseStock {
  symbol: string;
  is_active: boolean;
  previous_ltp: number;
  five_year_high: number;
  last_calculated_date: string;
}

interface AlertLogItem {
  symbol: string;
  date: string;
  price: number;
}

interface DashboardStats {
  watchlist_count: number;
  highs_count: number;
  alerts_count: number;
  fyers_connected: boolean;
  token_expires_in_hours: number;
  market_hours: string;
  scan_schedule: string[];
}

interface ToastState {
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'watchlist' | 'alerts'>('dashboard');
  
  // Real Backend Data States
  const [stats, setStats] = useState<DashboardStats>({
    watchlist_count: 0,
    highs_count: 0,
    alerts_count: 0,
    fyers_connected: false,
    token_expires_in_hours: 0,
    market_hours: '09:15 - 15:30 IST',
    scan_schedule: ['09:30', '11:30', '13:30', '15:30']
  });

  const [stocks, setStocks] = useState<DatabaseStock[]>([]);
  const [alerts, setAlerts] = useState<AlertLogItem[]>([]);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);

  // Search & Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [cacheFilter, setCacheFilter] = useState<'ALL' | 'CACHED' | 'MISSING'>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 12;

  // Modals & Action States
  const [showAddModal, setShowAddModal] = useState(false);
  const [addModalTab, setAddModalTab] = useState<'single' | 'excel'>('single');
  const [newSymbolInput, setNewSymbolInput] = useState('');
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  // Excel / CSV Bulk Import States
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [extractedSymbols, setExtractedSymbols] = useState<string[]>([]);
  const [isParsingExcel, setIsParsingExcel] = useState(false);
  const [isSubmittingBulk, setIsSubmittingBulk] = useState(false);

  const [stockToDelete, setStockToDelete] = useState<DatabaseStock | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (message: string, type: 'success' | 'error' | 'warning' | 'info' = 'info') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(prev => prev?.message === message ? null : prev);
    }, 5000);
  };

  // 1. Fetch Real Stats (/api/stats)
  const fetchStats = async () => {
    try {
      const res = await fetch('http://localhost:8000/api/stats');
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data) {
          setStats(data);
          setBackendOnline(true);
        }
      } else {
        setBackendOnline(false);
      }
    } catch {
      setBackendOnline(false);
    }
  };

  // 2. Fetch Real Stocks (/api/stocks)
  const fetchStocks = async () => {
    try {
      const res = await fetch('http://localhost:8000/api/stocks');
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.stocks)) {
          setStocks(data.stocks);
        }
      }
    } catch (e) {
      console.error('Error loading stocks:', e);
    }
  };

  // 3. Fetch Real Alerts Log (/api/alerts)
  const fetchAlerts = async () => {
    try {
      const res = await fetch('http://localhost:8000/api/alerts');
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.alerts)) {
          setAlerts(data.alerts);
        }
      }
    } catch (e) {
      console.error('Error loading alerts:', e);
    }
  };

  // Initial load
  useEffect(() => {
    // Check if redirected from FYERS login
    const params = new URLSearchParams(window.location.search);
    const authStatus = params.get('auth');
    if (authStatus === 'success') {
      showToast('✅ FYERS Account Connected Successfully! Live market quotes are now active.', 'success');
      // Clean query params from address bar without reloading
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (authStatus === 'error') {
      const errorMsg = params.get('msg') || 'Failed to authenticate with FYERS';
      showToast(`❌ FYERS Login Failed: ${errorMsg}`, 'error');
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const loadAll = async () => {
      await Promise.all([fetchStats(), fetchStocks(), fetchAlerts()]);
    };
    loadAll();

    // Auto-refresh stats & alerts every 20 seconds
    const interval = setInterval(() => {
      fetchStats();
      fetchAlerts();
    }, 20000);
    return () => clearInterval(interval);
  }, []);

  // Filter & Search stocks
  const filteredStocks = useMemo(() => {
    return stocks.filter(stock => {
      const cleanSym = stock.symbol.replace('NSE:', '').replace('-EQ', '');
      const matchesSearch = 
        stock.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
        cleanSym.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;
      if (cacheFilter === 'CACHED') return stock.five_year_high > 0;
      if (cacheFilter === 'MISSING') return stock.five_year_high === 0;
      return true;
    });
  }, [stocks, searchQuery, cacheFilter]);

  // Paginated Stocks
  const paginatedStocks = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredStocks.slice(start, start + itemsPerPage);
  }, [filteredStocks, currentPage]);

  const totalPages = Math.ceil(filteredStocks.length / itemsPerPage) || 1;

  // Real Action: Trigger Live Scan (/api/scanner/run)
  const handleRunScan = async () => {
    setIsScanning(true);
    showToast('⚡ Scanning your watchlist for 5-Year High breakouts...', 'info');
    try {
      const res = await fetch('http://localhost:8000/api/scanner/run');
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.status === 'success') {
        const count = data.breakouts ? data.breakouts.length : 0;
        showToast(`✅ Market scan finished! Checked ${data.scanned || stocks.length} stocks. Found ${count} breakout${count === 1 ? '' : 's'}.`, 'success');
        fetchStats();
        fetchAlerts();
        fetchStocks();
      } else if (data.status === 'auth_error') {
        showToast('⚠️ FYERS Login Required: Click "FYERS Login" above to connect your account for live market quotes.', 'warning');
      } else if (data.status === 'empty') {
        showToast('⚠️ Watchlist is empty. Add stocks to start scanning.', 'warning');
      } else {
        showToast(`❌ Scan Failed: ${data.detail || data.message || 'Please check your connection.'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Please make sure your scanner service is running.', 'error');
    } finally {
      setIsScanning(false);
    }
  };

  // Real Action: Sync NIFTY 500 Universe (/api/universe/sync)
  const handleSyncUniverse = async () => {
    showToast('🔄 Syncing official NIFTY 500 stocks from NSE...', 'info');
    try {
      const res = await fetch('http://localhost:8000/api/universe/sync');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'success') {
        showToast('✅ NIFTY 500 universe sync started! Analyzing 5-year historical prices in background.', 'success');
        fetchStats();
        fetchStocks();
      } else {
        showToast(`❌ Universe Sync Failed: ${data.detail || data.message || 'Could not fetch list from NSE'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Could not reach the scanner service.', 'error');
    }
  };

  // Real Action: Send Telegram Test Alert (/api/alerts/test)
  const handleTestTelegram = async () => {
    showToast('🔔 Sending test breakout alert to your Telegram...', 'info');
    try {
      const res = await fetch('http://localhost:8000/api/alerts/test');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'success') {
        showToast('✅ Test breakout alert sent! Check your Telegram app.', 'success');
        fetchAlerts();
      } else {
        showToast(`❌ Telegram Alert Failed: ${data.detail || data.message || 'Check your Bot Token & Chat ID settings.'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Could not reach the scanner service.', 'error');
    }
  };

  // Real Action: Add Stock to Watchlist (/api/watchlist POST)
  const handleAddStock = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newSymbolInput.trim().toUpperCase();
    if (!raw) {
      showToast('⚠️ Please enter an NSE stock symbol (e.g. TATAMOTORS)', 'warning');
      return;
    }

    const clean = raw.replace('NSE:', '').replace('-EQ', '');
    setIsSubmittingAdd(true);
    showToast(`Adding ${clean} to tracking list & calculating 5-Year High...`, 'info');

    try {
      const res = await fetch('http://localhost:8000/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: clean })
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.status === 'success') {
        showToast(`✅ ${clean} added! 5-Year High benchmark is being calculated.`, 'success');
        setNewSymbolInput('');
        setShowAddModal(false);
        fetchStats();
        fetchStocks();
      } else {
        showToast(`❌ Could not add stock: ${data.detail || data.message || 'Invalid symbol format.'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Please start your scanner service.', 'error');
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // Real Action: Handle Excel / CSV File Selection & Extraction
  const handleExcelFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedFile(file);
    setIsParsingExcel(true);
    setExtractedSymbols([]);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = evt.target?.result;
        const workbook = XLSX.read(data, { type: 'array' });
        
        // Read first sheet
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        
        // Parse rows as 2D array
        const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 }) as any[][];
        if (!rows || rows.length === 0) {
          showToast('⚠️ The selected Excel/CSV file is empty.', 'warning');
          setIsParsingExcel(false);
          return;
        }

        // Common header exclusions
        const headerWords = new Set([
          'SYMBOL', 'SERIES', 'ISIN', 'DATE', 'PRICE', 'LTP', 'HIGH', 'LOW', 
          'CLOSE', 'OPEN', 'VOLUME', 'QTY', 'QUANTITY', 'BUY', 'SELL', 'CHANGE', 
          'PERCENT', 'TURNOVER', 'MARKET', 'CAP', 'INDEX', 'NSE', 'BSE', 'NAME', 
          'SECURITY', 'STATUS', 'TRADE', 'VALUE', 'TICKER', 'SCRIP', 'COMPANY'
        ]);

        // Find potential column index for symbol (e.g. column named SYMBOL / TICKER)
        let symbolColIndex = -1;
        const firstRow = rows[0] || [];
        for (let col = 0; col < firstRow.length; col++) {
          const val = String(firstRow[col] || '').trim().toUpperCase();
          if (val === 'SYMBOL' || val === 'TICKER' || val === 'SCRIP' || val.includes('SYMBOL')) {
            symbolColIndex = col;
            break;
          }
        }

        const foundSymbols: string[] = [];
        
        if (symbolColIndex !== -1) {
          // Extract from the identified symbol column
          for (let r = 1; r < rows.length; r++) {
            const cellVal = String(rows[r]?.[symbolColIndex] || '').trim().toUpperCase();
            const clean = cellVal.replace('NSE:', '').replace('-EQ', '').replace('.NS', '').replace('.BO', '').trim();
            if (clean && clean.length >= 2 && clean.length <= 25 && /^[A-Z0-9&-]+$/.test(clean) && !headerWords.has(clean)) {
              foundSymbols.push(clean);
            }
          }
        } else {
          // Auto-scan all columns and collect valid stock tickers
          for (const row of rows) {
            for (const cell of row) {
              const cellVal = String(cell || '').trim().toUpperCase();
              const clean = cellVal.replace('NSE:', '').replace('-EQ', '').replace('.NS', '').replace('.BO', '').trim();
              if (clean && clean.length >= 2 && clean.length <= 25 && /^[A-Z0-9&-]+$/.test(clean) && !headerWords.has(clean)) {
                foundSymbols.push(clean);
              }
            }
          }
        }

        const unique = Array.from(new Set(foundSymbols));
        setExtractedSymbols(unique);
        
        if (unique.length > 0) {
          showToast(`📊 Detected ${unique.length} stock symbols in ${file.name}`, 'info');
        } else {
          showToast('⚠️ No stock symbols found. Make sure your file has a "Symbol" column or ticker names.', 'warning');
        }
      } catch (err) {
        console.error('Error reading Excel:', err);
        showToast('❌ Error parsing Excel/CSV file. Please check file format.', 'error');
      } finally {
        setIsParsingExcel(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Real Action: Submit Bulk Imported Stocks
  const handleBulkImport = async () => {
    if (extractedSymbols.length === 0) {
      showToast('⚠️ No stock symbols to import. Please select a valid Excel or CSV file.', 'warning');
      return;
    }

    setIsSubmittingBulk(true);
    showToast(`⏳ Importing ${extractedSymbols.length} stocks into your watchlist...`, 'info');

    try {
      const res = await fetch('http://localhost:8000/api/watchlist/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols: extractedSymbols })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'success') {
        showToast(`✅ Successfully imported ${data.count} stocks! 5-Year historical highs calculation initiated in background.`, 'success');
        setShowAddModal(false);
        setUploadedFile(null);
        setExtractedSymbols([]);
        fetchStats();
        fetchStocks();
      } else {
        showToast(`❌ Bulk Import Failed: ${data.detail || data.message || 'Could not import stocks'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Could not reach the scanner service.', 'error');
    } finally {
      setIsSubmittingBulk(false);
    }
  };

  // Real Action: Delete Stock (/api/watchlist/{symbol} DELETE)
  const handleConfirmDelete = async () => {
    if (!stockToDelete) return;
    setIsDeleting(true);
    const sym = stockToDelete.symbol;
    const cleanSym = sym.replace('NSE:', '').replace('-EQ', '');

    showToast(`Removing ${cleanSym} from your watchlist...`, 'info');

    try {
      const res = await fetch(`http://localhost:8000/api/watchlist/${encodeURIComponent(sym)}`, {
        method: 'DELETE'
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.status === 'success') {
        showToast(`🗑️ ${cleanSym} removed from your monitored stocks list.`, 'success');
        setStockToDelete(null);
        fetchStats();
        fetchStocks();
      } else {
        showToast(`❌ Failed to remove stock: ${data.detail || data.message || 'Error occurred.'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Could not reach the scanner service.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Real Action: Refresh 5-Year High Benchmark (/api/stocks/recalculate/{symbol} POST)
  const handleRecalculate = async (symbol: string) => {
    const clean = symbol.replace('NSE:', '').replace('-EQ', '');
    showToast(`🔄 Refreshing 5-Year High benchmark for ${clean}...`, 'info');
    try {
      const res = await fetch(`http://localhost:8000/api/stocks/recalculate/${encodeURIComponent(symbol)}`, {
        method: 'POST'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'success') {
        showToast(`✅ 5-Year High resistance updated for ${clean}.`, 'success');
        setTimeout(() => fetchStocks(), 2500);
      } else {
        showToast(`❌ Update Failed: ${data.detail || data.message || 'Could not fetch history.'}`, 'error');
      }
    } catch {
      showToast('❌ Scanner Engine Offline: Could not reach the scanner service.', 'error');
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar - Clean Trader Navigation */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="logo-badge">
            <Activity size={22} />
          </div>
          <span>StockScan</span>
        </div>

        <nav className="nav-links">
          <a 
            className={`nav-item ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <Layers size={19} />
            <span>Market Dashboard</span>
            <span className="nav-badge">{stats.watchlist_count}</span>
          </a>

          <a 
            className={`nav-item ${activeTab === 'watchlist' ? 'active' : ''}`}
            onClick={() => setActiveTab('watchlist')}
          >
            <Database size={19} />
            <span>Monitored Stocks</span>
          </a>

          <a 
            className={`nav-item ${activeTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setActiveTab('alerts')}
          >
            <Bell size={19} />
            <span>Breakout Alerts</span>
            {stats.alerts_count > 0 && (
              <span className="nav-badge">{stats.alerts_count}</span>
            )}
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div style={{ padding: '14px', background: '#FFFFFF', borderRadius: '16px', border: '1px solid var(--border-light)' }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Scanner Service Status
            </div>
            <div style={{ fontSize: '13.5px', fontWeight: 700, marginTop: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: backendOnline ? '#27AE60' : '#EB5757', boxShadow: backendOnline ? '0 0 8px rgba(39, 174, 96, 0.4)' : 'none' }}></div>
              <span>{backendOnline ? 'Engine Active & Scanning' : 'Scanner Offline'}</span>
            </div>
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '4px' }}>
              {backendOnline ? 'Real-time NSE market feed ready' : 'Start scanner service to resume'}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="main-content">
        {/* Header */}
        <header className="header">
          <div className="search-bar">
            <Search size={18} style={{ color: 'var(--text-muted)' }} />
            <input 
              type="text" 
              placeholder="Search stocks by symbol (e.g. RELIANCE, TATASTEEL)..." 
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            />
          </div>

          <div className="header-actions">
            {/* Market Hours Badge */}
            <div className="market-status-pill">
              <div className="live-dot"></div>
              <span>NSE Market Hours: {stats.market_hours}</span>
            </div>

            {/* FYERS Login Pill */}
            <a 
              href="http://localhost:8000/api/auth/login" 
              className="user-profile-pill"
              title="Connect your FYERS trading account"
              style={{ textDecoration: 'none' }}
            >
              <div className="user-avatar" style={{ background: stats.fyers_connected ? '#27AE60' : '#11142D' }}>
                <Key size={16} />
              </div>
              <span className="user-name">
                {stats.fyers_connected ? 'FYERS Feed Active' : 'Connect FYERS'}
              </span>
              <ExternalLink size={13} style={{ color: 'var(--text-secondary)' }} />
            </a>
          </div>
        </header>

        {/* Content Body */}
        <div className="dashboard-content">
          {/* Trader-friendly Offline Alert Banner */}
          {!backendOnline && (
            <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '16px', padding: '16px 20px', marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '14px', color: '#92400E' }}>
              <AlertTriangle size={22} style={{ color: '#F59E0B', flexShrink: 0 }} />
              <div style={{ fontSize: '13.5px', lineHeight: 1.5 }}>
                <b>Scanner Engine is Currently Offline:</b> Your <b>{stats.watchlist_count || 503} tracked stocks</b> and 5-year breakout monitors are saved. To resume live price checks and Telegram alerts, please start your scanner application.
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 1: TRADER MARKET DASHBOARD                           */}
          {/* ======================================================== */}
          {activeTab === 'dashboard' && (
            <div className="page-view-container">
              {/* Top Overview Cards */}
              <div className="top-dashboard-grid">
                {/* Monitored Universe Card */}
                <div className="light-card">
                  <div className="overview-card-header">
                    <div>
                      <span className="card-label">Monitored Stock Universe</span>
                      <div className="card-big-value">
                        {stats.watchlist_count} <span style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-secondary)' }}>Equities Tracked</span>
                      </div>
                    </div>
                    <span className="pill-tag positive">
                      <CheckCircle2 size={14} />
                      5-Year Breakout Strategy
                    </span>
                  </div>

                  <div className="card-subtext" style={{ marginTop: '14px' }}>
                    <span className="pill-tag dark">Resistance Benchmarks</span>
                    <span><b>{stats.highs_count}</b> / {stats.watchlist_count} 5-Year Highs Ready</span>
                    <span>•</span>
                    <span style={{ color: stats.fyers_connected ? 'var(--positive)' : 'var(--negative)', fontWeight: 600 }}>
                      {stats.fyers_connected ? 'Live Price Feed Connected' : 'FYERS Login Required'}
                    </span>
                  </div>

                  <div style={{ marginTop: '24px', display: 'flex', gap: '24px', borderTop: '1px solid var(--border-light)', paddingTop: '18px' }}>
                    <div>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', fontWeight: 700, letterSpacing: '0.04em' }}>AUTOMATIC SCAN SCHEDULE (IST)</div>
                      <div style={{ fontSize: '14px', fontWeight: 700, marginTop: '3px', color: 'var(--text-primary)' }}>
                        {stats.scan_schedule ? stats.scan_schedule.join(' • ') : '09:30 • 11:30 • 13:30 • 15:30'}
                      </div>
                    </div>
                    <div style={{ borderLeft: '1px solid var(--border-light)', paddingLeft: '24px' }}>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', fontWeight: 700, letterSpacing: '0.04em' }}>TOTAL BREAKOUTS DETECTED</div>
                      <div style={{ fontSize: '14px', fontWeight: 700, marginTop: '3px', color: 'var(--positive)' }}>
                        {stats.alerts_count} Stocks Alerted
                      </div>
                    </div>
                  </div>
                </div>

                {/* Engine Card & Action Buttons */}
                <div>
                  <div className="dark-wallet-card">
                    <div className="wallet-top">
                      <div className="wallet-chip"></div>
                      <div className="wallet-status-badge">
                        {backendOnline ? '● Scanner Live' : '○ Scanner Paused'}
                      </div>
                    </div>

                    <div className="wallet-number">
                      NSE BREAKOUT SCANNER
                    </div>

                    <div className="wallet-footer">
                      <div>
                        <div className="wallet-holder-label">Strategy Trigger</div>
                        <div className="wallet-holder-name">Current Price &gt; 5Y High</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="wallet-holder-label">Market Feed</div>
                        <div className="wallet-holder-name">Real-Time NSE Quotes</div>
                      </div>
                    </div>
                  </div>

                  {/* 4 Trader Action Buttons */}
                  <div className="quick-action-grid">
                    <button 
                      className={`action-btn ${isScanning ? 'active-primary' : ''}`}
                      onClick={handleRunScan}
                      disabled={isScanning}
                      title="Perform an immediate price scan across all tracked stocks"
                    >
                      <div className="action-icon-wrap">
                        <Play size={16} />
                      </div>
                      <span>{isScanning ? 'Scanning...' : 'Scan Market Now'}</span>
                    </button>

                    <button 
                      className="action-btn" 
                      onClick={handleSyncUniverse}
                      title="Update official NIFTY 500 stocks list from NSE"
                    >
                      <div className="action-icon-wrap">
                        <RefreshCw size={16} />
                      </div>
                      <span>Sync NIFTY 500</span>
                    </button>

                    <button 
                      className="action-btn" 
                      onClick={handleTestTelegram}
                      title="Send a verification test message to your Telegram app"
                    >
                      <div className="action-icon-wrap">
                        <Send size={16} />
                      </div>
                      <span>Test Telegram</span>
                    </button>

                    <a 
                      href="http://localhost:8000/api/auth/login" 
                      className="action-btn"
                      title="Connect or re-authenticate your FYERS trading account"
                      style={{ textDecoration: 'none' }}
                    >
                      <div className="action-icon-wrap">
                        <Key size={16} />
                      </div>
                      <span>FYERS Login</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Monitored Stocks Preview Table */}
              <div className="table-panel">
                <div className="section-header">
                  <div>
                    <span className="section-title">Tracked Stocks ({stocks.length})</span>
                    <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      Equities actively monitored against 5-year historical peak resistances
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button 
                      className="btn-primary-modal" 
                      style={{ padding: '8px 16px', fontSize: '13px' }}
                      onClick={() => setShowAddModal(true)}
                    >
                      <Plus size={15} />
                      <span>Track New Stock</span>
                    </button>

                    <button 
                      className="action-btn"
                      style={{ padding: '8px 16px', flexDirection: 'row', gap: '6px' }}
                      onClick={() => setActiveTab('watchlist')}
                    >
                      <span>View All ({stocks.length})</span>
                    </button>
                  </div>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Stock Symbol</th>
                        <th>5-Year High (Resistance)</th>
                        <th>Last Checked Price (LTP)</th>
                        <th>Benchmark Last Calculated</th>
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stocks.slice(0, 8).map(stock => {
                        const cleanSym = stock.symbol.replace('NSE:', '').replace('-EQ', '');
                        return (
                          <tr key={stock.symbol}>
                            <td>
                              <div className="stock-cell">
                                <div className="stock-logo">
                                  {cleanSym.substring(0, 2)}
                                </div>
                                <div>
                                  <div style={{ fontWeight: 700 }}>{cleanSym}</div>
                                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{stock.symbol}</div>
                                </div>
                              </div>
                            </td>
                            <td style={{ fontWeight: 700, fontSize: '14.5px' }}>
                              {stock.five_year_high > 0 ? (
                                `₹${stock.five_year_high.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                              ) : (
                                <span style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Calculating High...</span>
                              )}
                            </td>
                            <td style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                              {stock.previous_ltp > 0 ? `₹${stock.previous_ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                            </td>
                            <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
                              {stock.last_calculated_date || 'In Progress'}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                                <button 
                                  className="notif-pill-btn"
                                  onClick={() => handleRecalculate(stock.symbol)}
                                  title="Refresh the 5-Year High calculation for this stock"
                                >
                                  Refresh 5Y High
                                </button>
                                <button 
                                  className="btn-delete-row"
                                  onClick={() => setStockToDelete(stock)}
                                  title="Remove this stock from your watchlist"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 2: WATCHLIST & 5-YEAR HIGHS PAGE                     */}
          {/* ======================================================== */}
          {activeTab === 'watchlist' && (
            <div className="page-view-container">
              <div className="page-header-banner">
                <div>
                  <h1 className="page-header-title">Watchlist &amp; 5-Year High Resistance Benchmarks</h1>
                  <p className="page-header-subtitle">
                    Manage the stocks you monitor. When adding a stock, its 5-year historical peak is automatically calculated.
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '12px' }}>
                  <button 
                    className="btn-primary-modal"
                    onClick={() => setShowAddModal(true)}
                  >
                    <Plus size={16} />
                    <span>Track New Stock</span>
                  </button>

                  <button 
                    className="action-btn"
                    style={{ padding: '10px 18px', flexDirection: 'row', gap: '8px' }}
                    onClick={handleSyncUniverse}
                  >
                    <RefreshCw size={15} />
                    <span>Sync NIFTY 500</span>
                  </button>
                </div>
              </div>

              {/* Table Panel */}
              <div className="table-panel">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '14px' }}>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button 
                      className={`filter-pill ${cacheFilter === 'ALL' ? 'active' : ''}`}
                      onClick={() => { setCacheFilter('ALL'); setCurrentPage(1); }}
                    >
                      All Stocks ({stocks.length})
                    </button>
                    <button 
                      className={`filter-pill ${cacheFilter === 'CACHED' ? 'active' : ''}`}
                      onClick={() => { setCacheFilter('CACHED'); setCurrentPage(1); }}
                    >
                      5Y Highs Ready ({stocks.filter(s => s.five_year_high > 0).length})
                    </button>
                    <button 
                      className={`filter-pill ${cacheFilter === 'MISSING' ? 'active' : ''}`}
                      onClick={() => { setCacheFilter('MISSING'); setCurrentPage(1); }}
                    >
                      Pending Calculation ({stocks.filter(s => s.five_year_high === 0).length})
                    </button>
                  </div>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Stock Symbol</th>
                        <th>5-Year High (Resistance)</th>
                        <th>Last Checked Price (LTP)</th>
                        <th>Benchmark Last Updated</th>
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedStocks.map(stock => {
                        const cleanSym = stock.symbol.replace('NSE:', '').replace('-EQ', '');
                        return (
                          <tr key={stock.symbol}>
                            <td>
                              <div className="stock-cell">
                                <div className="stock-logo">
                                  {cleanSym.substring(0, 2)}
                                </div>
                                <div>
                                  <div style={{ fontWeight: 700 }}>{cleanSym}</div>
                                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{stock.symbol}</div>
                                </div>
                              </div>
                            </td>
                            <td style={{ fontWeight: 700, fontSize: '14.5px' }}>
                              {stock.five_year_high > 0 ? (
                                `₹${stock.five_year_high.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                              ) : (
                                <span style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Calculating High...</span>
                              )}
                            </td>
                            <td style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                              {stock.previous_ltp > 0 ? `₹${stock.previous_ltp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                            </td>
                            <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
                              {stock.last_calculated_date || 'In Progress'}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                                <button 
                                  className="notif-pill-btn"
                                  onClick={() => handleRecalculate(stock.symbol)}
                                  title="Refresh the 5-Year High calculation for this stock"
                                >
                                  Refresh 5Y High
                                </button>
                                <button 
                                  className="btn-delete-row"
                                  onClick={() => setStockToDelete(stock)}
                                  title="Remove this stock from your watchlist"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="pagination-bar">
                  <span style={{ fontSize: '13px', color: 'var(--text-secondary)', fontWeight: 500 }}>
                    Page {currentPage} of {totalPages} ({filteredStocks.length} stocks)
                  </span>

                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button 
                      className="pagination-btn"
                      onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                      disabled={currentPage === 1}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button 
                      className="pagination-btn"
                      onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                      disabled={currentPage === totalPages}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 3: BREAKOUT ALERTS HISTORY                           */}
          {/* ======================================================== */}
          {activeTab === 'alerts' && (
            <div className="page-view-container">
              <div className="page-header-banner">
                <div>
                  <h1 className="page-header-title">Breakout Alerts History</h1>
                  <p className="page-header-subtitle">
                    Recorded Telegram breakout alerts delivered when stocks surged above their 5-year historical highs.
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '12px' }}>
                  <button 
                    className="action-btn active-primary"
                    style={{ padding: '10px 18px', flexDirection: 'row', gap: '8px' }}
                    onClick={handleTestTelegram}
                  >
                    <Send size={15} />
                    <span>Send Test Alert</span>
                  </button>

                  <button 
                    className="action-btn"
                    style={{ padding: '10px 18px', flexDirection: 'row', gap: '8px' }}
                    onClick={fetchAlerts}
                  >
                    <RefreshCw size={15} />
                    <span>Refresh Alerts</span>
                  </button>
                </div>
              </div>

              {/* Alerts Log Table */}
              <div className="table-panel">
                {alerts.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                    <Bell size={42} style={{ color: 'var(--text-muted)', marginBottom: '14px' }} />
                    <div style={{ fontSize: '17px', fontWeight: 700, color: 'var(--text-primary)' }}>
                      No Breakout Alerts Recorded Yet Today
                    </div>
                    <p style={{ fontSize: '13.5px', marginTop: '6px', maxWidth: '500px', margin: '6px auto 0', lineHeight: 1.5 }}>
                      When any of your tracked stocks cross their 5-year high resistance during market hours, instant alerts will appear here and on your Telegram.
                    </p>
                    <button 
                      className="btn-primary-modal" 
                      style={{ margin: '22px auto 0' }}
                      onClick={handleRunScan}
                    >
                      <Play size={15} />
                      <span>Scan Market Now</span>
                    </button>
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Stock Symbol</th>
                          <th>Breakout Price (LTP)</th>
                          <th>Alert Date &amp; Time</th>
                          <th>Delivery Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {alerts.map((item, index) => {
                          const cleanSym = item.symbol.replace('NSE:', '').replace('-EQ', '');
                          return (
                            <tr key={index}>
                              <td>
                                <div className="stock-cell">
                                  <div className="stock-logo">{cleanSym.substring(0, 2)}</div>
                                  <div>
                                    <div style={{ fontWeight: 700 }}>{cleanSym}</div>
                                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{item.symbol}</div>
                                  </div>
                                </div>
                              </td>
                              <td style={{ fontWeight: 700, color: 'var(--positive)', fontSize: '15px' }}>
                                ₹{item.price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </td>
                              <td style={{ color: 'var(--text-secondary)' }}>
                                {item.date}
                              </td>
                              <td>
                                <span className="pill-tag positive">
                                  <CheckCircle2 size={13} /> Delivered to Telegram
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

        </div>
      </main>

      {/* ======================================================== */}
      {/* MODAL 1: TRACK NEW STOCK MODAL                            */}
      {/* ======================================================== */}
      {showAddModal && (
        <div className="modal-overlay" onClick={() => setShowAddModal(false)}>
          <div className="modal-card" onClick={e => e.stopPropagation()} style={{ maxWidth: addModalTab === 'excel' ? '540px' : '480px' }}>
            <div className="modal-header">
              <div className="modal-title">
                {addModalTab === 'single' ? <Plus size={20} /> : <FileSpreadsheet size={20} />}
                <span>Add Stocks to Watchlist</span>
              </div>
              <button className="modal-close-btn" onClick={() => setShowAddModal(false)}>
                <X size={20} />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="modal-tabs">
              <button 
                type="button"
                className={`modal-tab-btn ${addModalTab === 'single' ? 'active' : ''}`}
                onClick={() => setAddModalTab('single')}
              >
                <Plus size={15} />
                <span>Single Stock</span>
              </button>
              <button 
                type="button"
                className={`modal-tab-btn ${addModalTab === 'excel' ? 'active' : ''}`}
                onClick={() => setAddModalTab('excel')}
              >
                <FileSpreadsheet size={15} />
                <span>Bulk Excel / CSV</span>
              </button>
            </div>

            {addModalTab === 'single' ? (
              <form onSubmit={handleAddStock}>
                <div className="modal-body">
                  <div className="modal-field">
                    <label className="modal-label">NSE Stock Symbol *</label>
                    <input 
                      type="text" 
                      className="modal-input" 
                      placeholder="e.g. TATAMOTORS, RELIANCE, INFY" 
                      value={newSymbolInput}
                      onChange={e => setNewSymbolInput(e.target.value)}
                      autoFocus
                      required
                    />
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Enter any valid NSE equity symbol. It will be added to your live breakout monitoring list.
                    </span>
                  </div>

                  <div style={{ background: 'var(--bg-subtle)', borderRadius: '14px', padding: '14px', fontSize: '12.5px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    💡 <b>Automatic Resistance Calculation:</b> Once added, our scanner automatically fetches the last 5 years of daily trading history to calculate the stock's 5-year high resistance level.
                  </div>
                </div>

                <div className="modal-footer">
                  <button 
                    type="button" 
                    className="btn-secondary" 
                    onClick={() => setShowAddModal(false)}
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    className="btn-primary-modal"
                    disabled={isSubmittingAdd}
                  >
                    <Plus size={16} />
                    <span>{isSubmittingAdd ? 'Analyzing...' : 'Track Stock'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <div>
                <div className="modal-body">
                  <div className="excel-dropzone">
                    <input 
                      type="file" 
                      accept=".xlsx, .xls, .csv" 
                      onChange={handleExcelFileChange}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                      <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#11142D', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                        <UploadCloud size={24} />
                      </div>
                      <div style={{ fontWeight: 700, fontSize: '14.5px', color: 'var(--text-primary)' }}>
                        {uploadedFile ? uploadedFile.name : 'Choose Excel / CSV File'}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                        Click to browse or drag &amp; drop .xlsx, .xls, or .csv file
                      </div>
                    </div>
                  </div>

                  {isParsingExcel && (
                    <div style={{ textAlign: 'center', padding: '12px', color: 'var(--text-secondary)', fontSize: '13px' }}>
                      ⏳ Analyzing spreadsheet columns...
                    </div>
                  )}

                  {uploadedFile && !isParsingExcel && extractedSymbols.length > 0 && (
                    <div>
                      <div className="excel-preview-badge" style={{ marginBottom: '10px' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Check size={16} />
                          <b>{extractedSymbols.length} Stock Symbols Detected</b>
                        </span>
                        <span style={{ fontSize: '11px', color: '#047857' }}>
                          {(uploadedFile.size / 1024).toFixed(1)} KB
                        </span>
                      </div>

                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px', fontWeight: 600 }}>
                        Preview of stocks to be imported:
                      </div>

                      <div className="symbol-preview-chips">
                        {extractedSymbols.slice(0, 20).map(sym => (
                          <span key={sym} className="symbol-preview-chip">
                            {sym}
                          </span>
                        ))}
                        {extractedSymbols.length > 20 && (
                          <span className="symbol-preview-chip" style={{ background: 'var(--bg-subtle)', color: 'var(--text-muted)' }}>
                            +{extractedSymbols.length - 20} more
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {uploadedFile && !isParsingExcel && extractedSymbols.length === 0 && (
                    <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '12px', padding: '12px', color: '#991B1B', fontSize: '12.5px' }}>
                      ⚠️ No valid stock symbols could be found. Please ensure the file contains a column with equity tickers (e.g. RELIANCE, TCS, INFY).
                    </div>
                  )}

                  <div style={{ background: 'var(--bg-subtle)', borderRadius: '14px', padding: '12px', fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    💡 <b>Tip:</b> You can upload official Nifty indices, TradingView watchlists, or Screener.in export sheets directly. 5-year historical highs will be calculated in the background for all imported stocks.
                  </div>
                </div>

                <div className="modal-footer">
                  <button 
                    type="button" 
                    className="btn-secondary" 
                    onClick={() => setShowAddModal(false)}
                  >
                    Cancel
                  </button>
                  <button 
                    type="button" 
                    className="btn-primary-modal"
                    disabled={isSubmittingBulk || extractedSymbols.length === 0}
                    onClick={handleBulkImport}
                  >
                    <FileSpreadsheet size={16} />
                    <span>
                      {isSubmittingBulk 
                        ? 'Importing...' 
                        : extractedSymbols.length > 0 
                          ? `Import ${extractedSymbols.length} Stocks` 
                          : 'Import Stocks'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL 2: REMOVE STOCK CONFIRMATION MODAL                  */}
      {/* ======================================================== */}
      {stockToDelete && (
        <div className="modal-overlay" onClick={() => setStockToDelete(null)}>
          <div className="modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title" style={{ color: '#EF4444' }}>
                <AlertTriangle size={20} />
                <span>Remove Stock from Tracking?</span>
              </div>
              <button className="modal-close-btn" onClick={() => setStockToDelete(null)}>
                <X size={20} />
              </button>
            </div>

            <div className="modal-body">
              <p style={{ fontSize: '14px', lineHeight: 1.6, color: 'var(--text-primary)' }}>
                Are you sure you want to stop tracking <b>{stockToDelete.symbol.replace('NSE:', '').replace('-EQ', '')}</b>?
              </p>

              <div style={{ background: '#FEF2F2', border: '1px solid #FEE2E2', borderRadius: '14px', padding: '14px', color: '#991B1B', fontSize: '12.5px', lineHeight: 1.5 }}>
                ⚠️ <b>Notice:</b> You will no longer receive breakout alerts for this stock, and its 5-year resistance benchmark (<b>₹{stockToDelete.five_year_high.toLocaleString()}</b>) will be removed from your active list.
              </div>
            </div>

            <div className="modal-footer">
              <button 
                type="button" 
                className="btn-secondary" 
                onClick={() => setStockToDelete(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button 
                type="button" 
                className="btn-danger-modal"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
              >
                <Trash2 size={16} />
                <span>{isDeleting ? 'Removing...' : 'Remove Stock'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Trader-friendly Toast Notification */}
      {toast && (
        <div className={`toast-banner toast-${toast.type}`}>
          {toast.type === 'success' && <CheckCircle2 size={18} style={{ color: '#4ADE80', flexShrink: 0 }} />}
          {toast.type === 'error' && <AlertCircle size={18} style={{ color: '#F87171', flexShrink: 0 }} />}
          {toast.type === 'warning' && <AlertTriangle size={18} style={{ color: '#FBBF24', flexShrink: 0 }} />}
          {toast.type === 'info' && <Zap size={18} style={{ color: '#38BDF8', flexShrink: 0 }} />}
          <span style={{ lineHeight: 1.4 }}>{toast.message}</span>
          <button 
            className="toast-close-btn" 
            onClick={() => setToast(null)}
            title="Dismiss notification"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
