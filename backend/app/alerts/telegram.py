import requests
from app.config.settings import settings

def send_telegram_alert(message: str) -> bool:
    """
    Sends a message to the configured Telegram chat.
    Requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env.
    """
    token = settings.telegram_bot_token
    chat_id = settings.telegram_chat_id
    
    if not token or not chat_id:
        err = "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is missing in .env"
        print(f"Telegram alert not sent: {err}")
        raise ValueError(err)
        
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = {
        "chat_id": chat_id,
        "text": message,
        "parse_mode": "HTML"
    }
    
    try:
        response = requests.post(url, json=payload, timeout=10)
        response.raise_for_status()
        print(f"Telegram alert sent successfully.")
        return True
    except Exception as e:
        print(f"Failed to send Telegram alert: {e}")
        raise Exception(f"Telegram API delivery failed: {e}")
