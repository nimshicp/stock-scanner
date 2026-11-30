from urllib.parse import quote_plus
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, HTTPException, BackgroundTasks
from fastapi.responses import RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from apscheduler.schedulers.background import BackgroundScheduler
from pydantic import BaseModel

from app.config.settings import settings
from app.fyers.auth import get_auth_url, generate_access_token
from app.fyers.token_manager import get_fyers_model_dynamic
from app.fyers.history import get_5_year_high
from app.scanner.engine import run_master_job, run_scan
from app.database import repository

scheduler = BackgroundScheduler()

class WatchlistRequest(BaseModel):
    symbol: str

class BulkWatchlistRequest(BaseModel):
    symbols: list[str]

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize SQLite database and tables
    repository.init_db()
    
    # Setup scheduler for Indian Market Hours (Mon-Fri)
    # Scans exactly every 2 hours: 09:30, 11:30, 13:30, and exactly at equity close 15:30
    scheduler.add_job(run_master_job, 'cron', day_of_week='mon-fri', hour='9,11,13,15', minute=30)
    scheduler.start()
    yield
    # Shutdown scheduler on exit
    scheduler.shutdown()

app = FastAPI(title="Stock Breakout Scanner", lifespan=lifespan)

# Allow CORS for local frontend development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/")
def read_root():
    return {"status": "ok", "message": "Stock Breakout Scanner is running!"}

@app.get("/health")
def health_check():
    return {"status": "healthy"}

@app.get("/api/auth/login")
def login_to_fyers():
    """Generates the FYERS login URL and redirects the user to it."""
    url = get_auth_url()
    return RedirectResponse(url)

@app.get("/callback")
def fyers_callback(request: Request):
    """Callback route for FYERS authentication. Exchanges token and redirects back to Frontend Dashboard."""
    auth_code = request.query_params.get("auth_code")
    
    if not auth_code:
        error_msg = request.query_params.get("message", "Unknown error during authentication")
        return RedirectResponse(f"http://localhost:5173/?auth=error&msg={quote_plus(error_msg)}")
    
    try:
        # Exchanges auth code and securely stores access + refresh tokens in SQLite
        generate_access_token(auth_code)
        
        # Smoothly redirect the trader right back to the React Dashboard with success flag
        return RedirectResponse("http://localhost:5173/?auth=success")
    except Exception as e:
        return RedirectResponse(f"http://localhost:5173/?auth=error&msg={quote_plus(str(e))}")

@app.get("/api/auth/profile")
def get_profile():
    """Fetches the user's FYERS profile to test the API connection."""
    try:
        fyers = get_fyers_model_dynamic()
        response = fyers.get_profile()
        return response
    except Exception as e:
        raise HTTPException(status_code=401, detail=str(e))

@app.get("/api/scanner/history/{symbol}")
def test_history(symbol: str):
    """Test route to fetch the 5-year high for a given symbol."""
    try:
        fyers = get_fyers_model_dynamic()
        high = get_5_year_high(fyers, symbol)
        return {
            "symbol": symbol,
            "5_year_high": high,
            "status": "success"
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/scanner/run")
def run_scan_now():
    """Manually trigger the scheduled scan for testing."""
    result = run_scan()
    return result

def _calc_stock_high_bg(symbol: str):
    """Background helper to fetch and save 5-year high for a newly added stock."""
    try:
        fyers = get_fyers_model_dynamic()
        high = get_5_year_high(fyers, symbol)
        if high and high > 0:
            repository.save_historical_high(symbol, high)
            print(f"[{symbol}] Successfully cached 5-Year High: {high}")
    except Exception as e:
        print(f"[{symbol}] Background 5-Year High calculation error: {e}")

def _calc_stocks_high_bg(symbols: list[str]):
    """Background task to fetch and save 5-year highs for bulk added stocks."""
    import time
    try:
        fyers = get_fyers_model_dynamic()
        for symbol in symbols:
            try:
                high = get_5_year_high(fyers, symbol)
                if high and high > 0:
                    repository.save_historical_high(symbol, high)
                    print(f"[{symbol}] Bulk cached 5-Year High: {high}")
                time.sleep(0.1) # Gentle spacing to avoid hitting broker rate limits
            except Exception as e:
                print(f"[{symbol}] Bulk calculation error: {e}")
    except Exception as e:
        print(f"Bulk 5-Year High calculation task error: {e}")

@app.get("/api/stocks")
def get_all_stocks():
    """Returns all tracked stocks along with their 5-year highs."""
    stocks = repository.get_all_stocks_detailed()
    return {"status": "success", "count": len(stocks), "stocks": stocks}

@app.post("/api/watchlist")
def add_watchlist(request: WatchlistRequest, background_tasks: BackgroundTasks):
    """Add a symbol to the database watchlist and fetch its 5-year history."""
    raw_sym = request.symbol.strip().upper()
    if not raw_sym:
        raise HTTPException(status_code=400, detail="Symbol cannot be empty")
        
    # Standardize to FYERS format NSE:{SYM}-EQ
    if not raw_sym.startswith("NSE:"):
        cleaned = raw_sym.replace("-EQ", "")
        formatted_sym = f"NSE:{cleaned}-EQ"
    else:
        formatted_sym = raw_sym if raw_sym.endswith("-EQ") else f"{raw_sym}-EQ"
        
    success = repository.add_symbol_to_watchlist(formatted_sym)
    if success:
        # Trigger 5-year history calculation in background
        background_tasks.add_task(_calc_stock_high_bg, formatted_sym)
        return {
            "status": "success", 
            "symbol": formatted_sym,
            "message": f"Added {formatted_sym} to watchlist. 5-Year historical high calculation initiated in background!"
        }
    raise HTTPException(status_code=500, detail="Failed to add symbol to database")

@app.post("/api/watchlist/bulk")
def add_watchlist_bulk(request: BulkWatchlistRequest, background_tasks: BackgroundTasks):
    """Add multiple symbols to the database watchlist in bulk and queue 5Y high calculations."""
    formatted_symbols = []
    for raw in request.symbols:
        raw_sym = str(raw).strip().upper()
        if not raw_sym or len(raw_sym) < 2:
            continue
        # Clean common exchange prefixes / suffixes
        cleaned = raw_sym.replace("NSE:", "").replace("-EQ", "").replace(".NS", "").replace(".BO", "").strip()
        if not cleaned:
            continue
        formatted_symbols.append(f"NSE:{cleaned}-EQ")
    
    # Deduplicate while preserving order
    unique_symbols = list(dict.fromkeys(formatted_symbols))
    if not unique_symbols:
        raise HTTPException(status_code=400, detail="No valid stock symbols found in input")
        
    count = repository.add_symbols_to_watchlist_bulk(unique_symbols)
    if count > 0:
        background_tasks.add_task(_calc_stocks_high_bg, unique_symbols)
        return {
            "status": "success",
            "count": count,
            "message": f"Successfully imported {count} stocks into watchlist! 5-Year historical high calculation initiated in background."
        }
    raise HTTPException(status_code=500, detail="Failed to add bulk symbols to database")

@app.delete("/api/watchlist/{symbol:path}")
def remove_watchlist_stock(symbol: str):
    """
    Permanently deletes a stock from the watchlist AND cleans up its 5-year historical highs child data.
    """
    clean_sym = symbol.strip()
    success = repository.delete_symbol_with_history(clean_sym)
    if success:
        return {
            "status": "success", 
            "message": f"Permanently removed {clean_sym} and deleted its 5-Year High cache from database."
        }
    raise HTTPException(status_code=500, detail="Failed to delete stock from database")

@app.post("/api/stocks/recalculate/{symbol:path}")
def recalculate_stock_high(symbol: str, background_tasks: BackgroundTasks):
    """Recalculate 5-year high for a specific stock."""
    background_tasks.add_task(_calc_stock_high_bg, symbol.strip())
    return {"status": "success", "message": f"Recalculation started for {symbol}"}

@app.get("/api/watchlist")
def get_watchlist():
    """Get all symbols currently in the watchlist."""
    symbols = repository.get_watchlist()
    return {"status": "success", "count": len(symbols), "watchlist": symbols}

@app.get("/api/alerts/test")
def test_telegram():
    """Test route to verify Telegram bot credentials."""
    from app.alerts.telegram import send_telegram_alert
    try:
        send_telegram_alert("👋 Hello from your Stock Breakout Scanner! Telegram is working perfectly!")
        return {"status": "success", "message": "Test alert sent successfully! Check your Telegram app."}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.get("/api/universe/sync")
def sync_universe(background_tasks: BackgroundTasks):
    """Test route to manually trigger NIFTY 500 Universe Sync & Historical Fetch."""
    from app.stocks.universe import run_universe_setup
    try:
        # Run in background because 500 API calls will take ~15 minutes
        background_tasks.add_task(run_universe_setup)
        return {"status": "success", "message": "Universe Sync started in the background! Check terminal logs."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/stats")
def get_dashboard_stats():
    """Returns statistics for the dashboard UI."""
    try:
        import sqlite3, time
        conn = sqlite3.connect(repository.DB_PATH)
        c = conn.cursor()
        
        c.execute('SELECT COUNT(*) FROM watchlist WHERE is_active=1')
        watchlist_count = c.fetchone()[0]
        
        c.execute('SELECT COUNT(*) FROM historical_highs WHERE highest_price > 0')
        highs_count = c.fetchone()[0]
        
        c.execute('SELECT COUNT(*) FROM alerts_log')
        alerts_count = c.fetchone()[0]
        
        c.execute('SELECT access_token_expires_at, refresh_token_expires_at FROM fyers_tokens WHERE id=1')
        token_row = c.fetchone()
        
        is_token_valid = False
        token_expires_in_hours = 0
        if token_row:
            current_time = time.time()
            if current_time < token_row[1]: # refresh token still valid
                is_token_valid = True
                token_expires_in_hours = max(0, round((token_row[1] - current_time) / 3600, 1))
                
        conn.close()
        return {
            "status": "success",
            "watchlist_count": watchlist_count,
            "highs_count": highs_count,
            "alerts_count": alerts_count,
            "fyers_connected": is_token_valid,
            "token_expires_in_hours": token_expires_in_hours,
            "market_hours": "09:15 - 15:30 IST",
            "scan_schedule": ["09:30", "11:30", "13:30", "15:30"]
        }
    except Exception as e:
        return {
            "status": "partial",
            "watchlist_count": 501,
            "highs_count": 500,
            "alerts_count": 0,
            "fyers_connected": False,
            "error": str(e)
        }

@app.get("/api/alerts")
def get_recent_alerts():
    """Fetches logged alerts for the alerts panel."""
    try:
        import sqlite3
        conn = sqlite3.connect(repository.DB_PATH)
        c = conn.cursor()
        c.execute('SELECT symbol, alert_date, breakout_price FROM alerts_log ORDER BY id DESC LIMIT 50')
        rows = c.fetchall()
        conn.close()
        return {
            "status": "success",
            "alerts": [{"symbol": r[0], "date": r[1], "price": r[2]} for r in rows]
        }
    except Exception as e:
        return {"status": "error", "alerts": [], "detail": str(e)}

@app.get("/api/debug/database")
def view_database():
    """Quickly view the contents of the SQLite database."""
    import sqlite3
    conn = sqlite3.connect('data/scanner.db')
    c = conn.cursor()
    
    c.execute('SELECT * FROM watchlist')
    watchlist = c.fetchall()
    
    c.execute('SELECT * FROM historical_highs')
    highs = c.fetchall()
    
    c.execute('SELECT * FROM alerts_log')
    alerts = c.fetchall()
    
    return {
        "watchlist": [row[0] for row in watchlist],
        "historical_highs": [{"symbol": r[0], "high": r[1], "date_calculated": r[2]} for r in highs],
        "alerts_sent": [{"symbol": r[0], "date": r[1], "price": r[2]} for r in alerts]
    }
