# 三機連線人工量測表

適用於[第三階段 3A、3B1–2](performance-plan.md)。工具只核對填入的資料，無法證明鍵盤、實體裝置、畫面或網路條件真實。請保留原始記錄供複核。離線模擬、單機多視窗與測試資料不可當成實機證據。

## 建立與重跑

在專案根目錄使用 Node 24，輸出到新目錄。範本本身應為待驗。

```sh
dir="output/qa/crew-$(date +%s)"
mkdir "$dir" && node --import tsx tools/crew-evidence.ts --template > "$dir/runs.json"
node --import tsx tools/crew-evidence.ts "$dir/runs.json"
node --import tsx --test tools/crew-evidence.test.ts
```

- `pending`（退出碼 2）表示無輸入、缺測、重複跑次或網況不符。依 `pending` 的房主／接收者／網況補齊原始證據。
- `failed`（1）表示可比較的組別中有超標，缺測另列。無法讀檔或 JSON 損壞也會以 1 結束。
- `met`（0）只代表表內數值達門檻。裝置與原始紀錄仍須人工核實。重連、結算、增量與部署不在本表判定範圍。

## 跑測與填寫

1. 分別填入 `baseline`、`candidate` 版本和開關。固定三台實體裝置與職位，例如 `"devices":{"driver":"A","gunner":"B","loader":"C"}`。每台只開一個 iab，實體鍵盤經 PeerJS/WebRTC 連線。確認後填 `physicalIabKeyboard=true`。每次輸入與首次可見的權威回饋在同一台裝置上以單調時鐘配對，確認後填 `localMonotonicClock=true`。不可直接相減異機時間戳。
2. 依範本順序輪替房主。每名房主、每種網況各五對基準／候選，共 90 跑。每跑採相同路線、連續移動時長、設定與採樣間隔。每跑的 `trace` 填唯一原始紀錄路徑，保留裝置、視窗、DPR、畫質、網況、按鍵與影像配對、連線統計、序號及操作執行順序。兩名遠端各填自己的 `receivers` 列，`device` 對應其職位。
3. `normal` 不限速。`loss` 額外施加 100 ms RTT 加 1% 丟包，填 `addedRttMs=100`、`configuredLossPct=1`。`limited` 每條路徑填原吞吐量 `baselineBps`、一半速率 `capBps`（bit/s）、`limitedSeconds=10`、解除後第 2 秒的 `queueAt2sBytes`。用 WebRTC 實際統計與網路紀錄核實條件，再勾 `verifiedWebRTC`。只限制 HTTP 不算。
4. 下例為正常網路一列的欄位示意。按實際資料替換，陣列須填完整，無資料保持空白。

```json
{
  "role": "gunner", "device": "B", "verifiedWebRTC": true,
  "rttMs": 42, "jitterMs": 3, "observedLossPct": 0,
  "transferredBytes": 120000, "lastSequence": 210,
  "feedbackMs": [82, 77, 95], "movementGapsMs": [16, 35, 170, 16],
  "queueBytes": [0, 412, 0], "maxSnapshotBytes": 2080,
  "actionErrors": 0, "stuckKeys": 0
}
```

## 判定

- 同一房主、接收端、網況及版本合併五跑，至少 100 個可配對的 `feedbackMs`。P95 取升序第 ⌈0.95 × 筆數⌉ 個。候選最多比基準多 50 ms。
- `movementGapsMs` 填連續移動時相鄰顯示位置更新的間隔，剔除停車與斷線。只計超過 150 ms 的段數。正常不得增多，另兩種網況至少減少 20%，原為零必須保持零。
- 每跑記錄房主至該接收者的排隊位元組樣本與最大完整快照大小。每個候選限速跑次恢復後的排隊量須 ≤ 該路徑候選正常網路排隊 P95 加該跑最大完整快照。
- `actionErrors` 為離散操作漏失、重複和亂序次數合計，`stuckKeys` 為放開後仍持續輸入次數，兩者皆須為零。

### 逐對檢查

除合併統計外，依 `pair` 1–5 分別算每跑的回饋 P95 與停滯段數。兩項各自都要至少四對達標，且基準和候選各取五跑中位數後仍達相同門檻。報告中 `paired` 列出每跑原值、各對結果與兩版中位數。任一跑停滯從零增加、操作錯誤或黏鍵都直接失敗。解除限速後的排隊上限同時採合併與同跑次正常網路 P95 中較低者，每跑皆須達標。
