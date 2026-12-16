# CloseDoorBuildingControlAI

家庭智慧電器控制中樞面板的專案。第一個工具是 **家電對照工具（appliance_mapper）**：
找出家中網路裡哪個 IP / MAC 是哪一台家電，作為之後控制面板的裝置清單基礎。

## 家電對照工具

讀入 `arp -a` 的輸出（Windows、macOS、Linux 皆可）或路由器後台的 DHCP 用戶端清單文字，
解析出 IP 與 MAC，依內建的 OUI（MAC 前 6 碼）對照表辨識製造商，並推測可能是哪一台家電：

| 目標家電 | 辨識依據 |
| --- | --- |
| LG 吸塵器 | LG Electronics／LG Innotek 的 OUI，主機名稱含 `vacuum`、`CordZero` 等 |
| LG 電子衣櫥 | 同上，主機名稱含 `styler` |
| 中華電信 MOD 機上盒（BenQ 電視透過 HDMI 接在 MOD 上） | 主機名稱含 MOD、STB、IPTV、機上盒；見下方「判斷的限制」 |
| BenQ 電視（有連網的機型才會出現） | BenQ／佳世達（Qisda）的 OUI |
| 中華電信數據機（小烏龜） | Askey、Arcadyan、Sercomm 等電信設備代工廠 OUI；是預設閘道時可信度最高 |
| WiFi 機（無線分享器／中繼器） | ASUS（家中的中繼器）、TP-Link、D-Link、NETGEAR、Zyxel 等網通廠 OUI，或位址是預設閘道 |
| Philips 空氣清淨機 | Philips／Versuni 的 OUI，或 MXCHIP、Espressif 等 Wi-Fi 模組加上主機名稱 |
| Panasonic 冷氣 | Panasonic 的 OUI、WNC 啟碁的 Wi-Fi 模組，或其他模組加上主機名稱 |

**安全性**：只讀取文字，不修改任何網路或路由器設定；只用 Python 標準庫，不需要安裝任何套件。
`--run-arp` 只是執行一次 `arp -a` 讀取電腦的 ARP 快取。

### 需求

Python 3.8 以上，建議用 [uv](https://docs.astral.sh/uv/) 執行（不會安裝任何第三方套件）。

### 使用方式

用 uv 時，在專案資料夾執行 `uv run appliance-mapper` 加上下列參數即可，例如：

```bash
uv run appliance-mapper --run-arp --bluetooth
uv run appliance-mapper my_arp.txt --format json
```

不用 uv 時，把 `uv run appliance-mapper` 換成 `python -m appliance_mapper`：

```bash
# 直接讀取本機的 ARP 快取（Windows 可在「命令提示字元」或 PowerShell 執行）
python -m appliance_mapper --run-arp

# 先把 arp -a 存成檔案再解析
arp -a > my_arp.txt
python -m appliance_mapper my_arp.txt

# 從路由器後台複製 DHCP 用戶端清單，貼到文字檔後解析
python -m appliance_mapper my_dhcp.txt

# 輸出 JSON，或表格與 JSON 都要，或另存 JSON 檔
python -m appliance_mapper my_arp.txt --format json
python -m appliance_mapper my_arp.txt --format both --json-out devices.json

# 只列出可能是目標家電的裝置
python -m appliance_mapper my_arp.txt --only-matches
```

小提醒：ARP 快取只會列出電腦最近有通訊過的裝置。若少了某台家電，可先用手機 App 操作它一下，
或對整個網段 ping 一輪後再執行 `arp -a`。路由器的 DHCP 清單通常比較完整，也會附主機名稱。

### 藍牙裝置

加上 `--bluetooth` 會一併列出這台電腦已配對的藍牙裝置，並標示目前是否已連線（已連線的排在前面）。
同樣只讀取，不會配對、連線或修改藍牙設定。

```bash
# 網路裝置與藍牙裝置一起列
python -m appliance_mapper --run-arp --bluetooth

# 只看藍牙
python -m appliance_mapper --bluetooth
```

各系統讀取的方式：

| 系統 | 使用的唯讀指令 | 連線狀態 |
| --- | --- | --- |
| Windows | PowerShell `Get-PnpDevice -Class Bluetooth` | 讀取裝置的「已連線」屬性；部分驅動讀不到時顯示「未知」 |
| macOS | `system_profiler SPBluetoothDataType -json` | 已連線／未連線 |
| Linux | `bluetoothctl devices Connected` 與 `bluetoothctl devices` | 已連線／未連線 |

也可以先把清單存成檔案，再用 `--bluetooth-file` 讀入（可重複指定）：

```powershell
# Windows PowerShell：存成 JSON（指令內容與工具內 WINDOWS_SCRIPT 相同）
Get-PnpDevice -Class Bluetooth | ForEach-Object { $c = $null; try { $c = (Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15' -ErrorAction Stop).Data } catch {}; [pscustomobject]@{ FriendlyName = $_.FriendlyName; InstanceId = $_.InstanceId; Status = [string]$_.Status; Connected = $c } } | ConvertTo-Json -Compress > my_bt.json
python -m appliance_mapper --bluetooth-file my_bt.json
```

```bash
system_profiler SPBluetoothDataType -json > my_bt.json   # macOS
bluetoothctl devices > my_bt.txt                         # Linux
```

藍牙裝置一樣會用位址的 OUI 與裝置名稱推測可能家電（例如名稱含 Styler、Philips）。
藍牙低功耗裝置常用隨機位址，這時只能靠名稱判斷。

### 輸出範例

```
IP            MAC                主機名稱  製造商                     可能家電                            可信度
------------  -----------------  --------  -------------------------  ----------------------------------  ------
192.168.1.1   00:0A:EB:12:34:56  -         網通設備廠                 WiFi 機（無線分享器／中繼器）       高
192.168.1.20  00:1E:B2:AA:BB:01  -         LG                         LG 吸塵器、LG 電子衣櫥              中
192.168.1.30  1C:E1:92:11:22:33  -         BenQ／佳世達               BenQ 電視                           高
192.168.1.40  04:78:63:44:55:66  -         MXCHIP 慶科（Wi-Fi 模組）  Philips 空氣清淨機、Panasonic 冷氣  低
192.168.1.50  00:12:67:77:88:99  -         Panasonic                  Panasonic 冷氣                      中
192.168.1.60  DA:A1:19:01:02:03  -         （隨機 MAC）               -                                   -
```

JSON 每筆的欄位為 `類型`（網路／藍牙）、`連線狀態`（藍牙才有）、`IP`（藍牙為空字串）、`MAC`、`主機名稱`、`製造商`、`可能家電`（清單，依可能性排序）、`可信度`、`備註`。

### 自訂標籤

確認某台家電後，可寫一個標籤檔，之後就會直接顯示你取的名字：

```
# labels.csv：每行「MAC,名稱」
00-1E-B2-AA-BB-01,客廳 LG 吸塵器
00:12:67:77:88:99,主臥 Panasonic 冷氣
```

```bash
python -m appliance_mapper --run-arp --labels labels.csv
```

### 判斷的限制

- LG 吸塵器與電子衣櫥用同一類 Wi-Fi 模組，光看 MAC 分不出來。沒有主機名稱時兩者都會列出，
  可以把其中一台關機後再跑一次，看哪一筆消失。
- 許多家電（包含部分 Philips 空氣清淨機、Panasonic 冷氣的 Wi-Fi 轉接器）用 Espressif、MXCHIP、
  WNC 等模組廠的晶片，MAC 只會顯示模組廠，可信度標為「低」，同樣建議用開關機比對確認。
- 手機、平板、電腦常使用「隨機 MAC」（私人 Wi-Fi 位址），工具會標示出來，家電通常不會使用。
- 有些中繼器會替後方裝置代轉 MAC，讓好幾個 IP 共用中繼器的 MAC。工具會保留每一筆並在備註標出，
  這時要靠路由器或中繼器後台的用戶端清單才分得出是哪台家電。
- 中華電信 MOD 通常接在小烏龜的 IPTV 專用埠，由中華電信直接配發位址，不在家裡的區網上，
  所以 `arp -a` 和分享器的 DHCP 清單多半看不到它。只有透過 ASUS 等分享器的 IPTV／AiMesh 功能
  把 MOD 接進區網時才可能出現。MOD 的網卡廠商因機型而異，目前沒有放進 OUI 表，只靠主機名稱辨識。
- 預設閘道若未用 `--gateway` 指定，會把結尾為 `.1` 或 `.254` 的位址當作可能的閘道。

### 更新 OUI 對照表

內建表 `appliance_mapper/oui_data.py` 由 IEEE 官方清單產生，只保留與本專案相關的廠商。要更新時：

```bash
# 下載 https://standards-oui.ieee.org/oui/oui.txt 後
python tools/build_oui_table.py oui.txt > appliance_mapper/oui_data.py

# 或使用 npm 套件 oui-data 的 index.json（同樣整理自 IEEE；目前內建表由 2.1.79 版產生）
npm pack oui-data && tar xzf oui-data-*.tgz
python tools/build_oui_table.py package/index.json > appliance_mapper/oui_data.py
```

要加入其他廠商，修改 `tools/build_oui_table.py` 的 `RULES`，並在 `appliance_mapper/identify.py`
的 `VENDORS` 加上對應的顯示名稱與可能家電。

### 執行測試

```bash
uv run python -m unittest discover -s tests -t .
# 或
python -m unittest discover -s tests -t .
```
