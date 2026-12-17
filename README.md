# 家電控制中樞（CloseDoor Building Control AI）

家庭智慧電器的統一控制面板：Node.js 後端 + 網頁前端，繁體中文介面。
第一版**全部使用模擬驅動**，不會連到任何真實家電；介面與 API 先做好，之後逐一換成真實驅動。

![面板截圖](docs/panel-v2.png)

## 快速開始

需要 Node.js 18 以上（使用電腦上既有的 Node.js 即可），不需要 `npm install`，也不依賴任何第三方套件。

```bash
npm start          # 啟動於 http://127.0.0.1:3000
npm test           # 執行測試
```

環境變數：

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `PORT` | `3000` | 連接埠 |
| `HOST` | `127.0.0.1` | 只開放本機。要讓家中手機連線請設為 `0.0.0.0`（目前**沒有登入機制**，只建議在信任的家用網路使用） |
| `DEVICES_CONFIG` | `config/devices.json` | 裝置設定檔 |

## 目前的裝置

| 卡片 | 品牌 | 狀態 | 控制 |
| --- | --- | --- | --- |
| 掃地機器人 | LG | 狀態、電量、本次清掃面積 | 開始／暫停／返回充電、清掃模式、吸力 |
| 電子衣櫥 | LG Styler | 狀態、剩餘時間、門 | 電源、行程、開始／暫停 |
| 客廳電視 | BenQ | 訊號源、音量、靜音 | 電源、訊號源、音量、靜音 |
| 無線分享器 | 品牌待確認 | 網路、連線裝置數、下載速度、運作時間 | WiFi、訪客網路、重新啟動 |
| 光世代數據機（小烏龜） | 中華電信 | 網際網路、光纖訊號、方案、運作時間 | 重新啟動 |
| WiFi 中繼器 | ASUS | 上游連線、上游訊號、連線頻段、連線裝置數 | WiFi、指示燈、重新啟動 |
| 電腦音樂與藍牙 | 執行面板的電腦 | 目前播放裝置、藍牙裝置清單（只顯示，不控制） | 音樂輸出到哪個裝置（內建喇叭或已連線的藍牙音訊裝置）、音量 |
| 空氣清淨機 | Philips | PM2.5、空氣品質、濾網壽命 | 電源、模式、風速、兒童鎖 |
| 客廳冷氣 | Panasonic | 室內溫度／濕度、室外溫度 | 電源、運轉模式、設定溫度、風量、nanoe™ X |

模擬驅動會隨時間變化（冷氣讓室溫慢慢接近設定值、清淨機讓 PM2.5 下降、掃地機耗電後自動回充、電子衣櫥倒數），方便看出面板是否正確更新。

## 地點與種類

- 上方「地點」「種類」兩排標籤可同時篩選。
- 每張卡片上的「📍地點 ✎」可改該裝置的地點（選既有的或輸入新的）；「管理地點」可把地點改名，改成既有地點等於合併。
- 調整存在 `.data/device-settings.json`（可用 `SETTINGS_FILE` 改路徑），更新程式不會覆蓋。

## 目前的位址對應（2026-12-16 區網掃描）

- 電腦（MSI PS63，執行面板）.107、Apple 筆電（推測）.103、冷氣 .102／.104／.105／.106／.112、清淨機 .113、分享器 .110、數據機 .1。
- LG 電子衣櫥與手持吸塵器是 .101 與 .109（兩台都是 LG Innotek 模組、都沒開網頁），目前假設衣櫥 .101、吸塵器 .109，若相反在 `config/devices.json` 互換即可。
- 中華電信 MOD 通常直接接在數據機的 IPTV 埠，不在家用區網上，所以掃不到；BenQ 電視不連網。
- ASUS 中繼器在區網掃描中沒有出現（沒有 ASUS 的 MAC），可能在中繼模式下以其他方式橋接，待查。

## 在線偵測（實測）

卡片上「網路：在線／離線（實測 時間）」是真實資料：面板每 30 秒對設定檔裡的 IP 送 ping，再讀 `arp -a`，以 MAC 位址判斷裝置是否在區網上（DHCP 換 IP 也找得到）。只用作業系統內建指令，不需安裝。`PRESENCE=0` 可關閉。其他數值（溫度、PM2.5 等）仍是模擬資料。

## 架構

```
config/devices.json   每台裝置用哪個驅動、名稱、房間
src/drivers/base.js   DeviceDriver 共同介面＋依 schema 驗證指令
src/drivers/mock/     九種模擬驅動
src/drivers/index.js  驅動名稱 → 類別的目錄
src/hub.js            建立裝置、查詢、下指令、推進模擬時間
src/server.js         HTTP API 與靜態網頁
public/               前端（依 schema 自動產生卡片）
```

### API

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| GET | `/api/devices` | 所有裝置（描述＋即時狀態） |
| GET | `/api/devices/:id` | 單一裝置 |
| POST | `/api/devices/:id/commands` | 送指令，body：`{"key": "targetTemp", "value": 25}`；按鈕類動作不需 `value` |

錯誤回應格式為 `{"error": "說明"}`，狀態碼 400（參數錯誤）、404（找不到）、409（目前狀態不允許，例如關機中調音量）。

### 新增真實驅動

1. 在 `src/drivers/` 新增類別，繼承 `DeviceDriver`，提供 `static type`、`static schema`，並實作 `getState()` 與 `applyCommand(key, value)`。指令驗證（範圍、選項、型別）由基底類別依 schema 處理。可以直接沿用對應模擬驅動的 schema，讓前端卡片不變。
2. 在 `src/drivers/index.js` 註冊名稱，例如 `'thinq:styler'`。
3. 把 `config/devices.json` 中該裝置的 `driver` 改成新名稱，帳號、IP 等放在 `options`（金鑰請改用環境變數，不要提交到 git）。

## 各品牌真實整合方式（⚠ 全部待驗證）

以下是可能的方向，**尚未用你家的實際機型測試**，台灣機型與海外版常有差異，接上前需逐一確認。

| 裝置 | 可能的整合方式 | 待確認事項 |
| --- | --- | --- |
| LG 掃地機器人、LG 電子衣櫥 | **LG ThinQ Connect 官方 API**：在 [ThinQ 開發者網站](https://thinq.developer.lge.com/en/cloud/docs/thinq-connect/PAT-en) 申請個人存取權杖（PAT），透過雲端 API 讀取狀態與控制；官方有 Python SDK [`thinqconnect`](https://github.com/thinq-connect/pythinqconnect)，Home Assistant 內建 [LG ThinQ 整合](https://home-assistant.io/integrations/lg_thinq) 也是用它 | 台灣區帳號是否可申請 PAT；你的掃地機與 Styler 型號是否在支援清單；Styler 是否允許遠端啟動行程（多數家電需先在機器上開啟「遠端控制」） |
| Panasonic 冷氣 | 台灣機型多半使用 **Panasonic Smart App**（非海外的 Comfort Cloud），社群有非官方的 [Home Assistant 整合 panasonic_smart_app](https://github.com/osk2/panasonic_smart_app)，可參考其 API 呼叫方式；海外機型則可參考 [Comfort Cloud 整合 panasonic_cc](https://github.com/sockless-coding/panasonic_cc) | 你的冷氣是用哪個 App 綁定；非官方 API 可能隨 App 更新失效，且有登入次數限制 |
| Philips 空氣清淨機 | 舊款 Wi-Fi 機型支援**區網 CoAP 本地協定**，可參考 [philips-airpurifier-coap](https://github.com/kongo09/philips-airpurifier-coap)、[py-air-control](https://github.com/shexbeer/py-air-control)；完全本地、不經雲端 | 型號是否支援本地 CoAP（部分新款僅能用 Philips Air+ App 雲端控制，可能無本地介面） |
| BenQ 電視 | 若為 Android TV／Google TV 機種：開啟開發人員選項後用 **ADB over 網路** 控制電源、音量、訊號源；或用 Google Cast 控制媒體；也可透過其他 HDMI-CEC 裝置間接開關機 | 實際型號與作業系統；ADB 是否可在區網開啟；開機需否 Wake-on-LAN |
| 無線分享器 | 區網掃描發現 Zyxel 與 D-Link 裝置，可能是其中之一。依品牌而定：ASUS（路由器 API／Home Assistant AsusRouter）、TP-Link Deco（雲端 API）、Mesh 系統等；通用方式有 SNMP、UPnP 讀取流量 | **請告訴我分享器品牌與型號**；重新啟動等寫入操作多需管理者帳密 |

| ASUS WiFi 中繼器 | ASUS 路由器韌體（ASUSWRT）有區網網頁管理介面，社群 Python 套件 `asusrouter` 與 Home Assistant 的 [AsusRouter 整合](https://github.com/Vaskivskyi/ha-asusrouter) 用同一套本地 HTTP 介面讀狀態、重新啟動、開關 LED／WiFi | 型號；中繼（repeater）模式下可用的功能是否比路由器模式少；區網掃描沒看到 ASUS 製造商代碼，需確認它的 IP |
| 電腦音樂與藍牙（Windows） | 面板需在這台電腦上執行。**列出藍牙裝置**可用 Windows 內建的 PowerShell（如 `Get-PnpDevice -Class Bluetooth`），不需安裝任何東西；**切換預設播放裝置**Windows 沒有內建指令，常見做法是 PowerShell 模組 AudioDeviceCmdlets 或 NirSoft SoundVolumeView 這類小工具 | 切換輸出需要額外工具，**安裝前會先徵求你同意**；藍牙音訊裝置需先在 Windows 配對；部分 App（如 Spotify）可各自指定輸出，不一定跟隨系統預設 |
| 中華電信數據機（小烏龜） | 區網掃描在 192.168.1.1 發現 Askey（亞旭）裝置，與中華電信常見的光世代閘道器廠牌相符。可能透過網頁管理介面（預設 192.168.1.1）讀取連線狀態；部分機型支援 TR-064／UPnP IGD 查詢連線與流量 | 機型；管理介面帳密是否由中華電信鎖定；重新啟動是否允許用戶操作（**風險較高，建議先只做唯讀狀態**） |

建議的整合順序：Philips（本地協定、風險低）→ ASUS 中繼器（本地 API）→ LG ThinQ（官方 API）→ Panasonic → BenQ → 分享器。

## 下一步

- 依上表逐一確認機型並實作真實驅動
- 登入／權杖保護（開放到區網前必做）
- 情境與排程（例如「回家模式」：開冷氣＋清淨機自動）
- 改用 Server-Sent Events 即時推送，取代目前每 2 秒輪詢
