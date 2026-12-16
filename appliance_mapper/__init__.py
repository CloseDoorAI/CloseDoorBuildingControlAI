"""家電對照工具：從 arp -a 或路由器 DHCP 清單辨識家中智慧家電。

只讀取文字、不修改任何網路設定，僅使用 Python 標準庫。
"""

from .parser import Entry, normalize_mac, parse_text
from .identify import Result, identify, identify_all

__all__ = ["Entry", "Result", "normalize_mac", "parse_text", "identify", "identify_all"]
__version__ = "0.1.0"
