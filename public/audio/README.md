# 裝填手語音（選用錄音）

遊戲預設用瀏覽器語音合成念出「高爆彈，裝填完畢！」等通知。想換成真人錄音：

1. 把錄音放進這個資料夾（mp3／ogg／wav，建議 1 秒左右、開頭不留空白）。
2. 在 `manifest.json` 的 `callouts` 填入檔名，例如 `"loader-ready-he": "ready-he.mp3"`。
   - `loader-ready-he`、`loader-ready-ap`、`loader-ready-smoke`：依彈種播放（建議錄美式英語，例如喊「H E, UP!」）。
   - `loader-ready`：沒有對應彈種錄音時使用的通用版本。
3. 留空字串就維持語音合成。

錄音會自動經過車內通話器濾波（窄頻、輕微破音）並在前面加上按鍵聲，錄的時候用一般喊話音量即可。請只放自己錄製或授權允許的音檔。

## 主炮錄音

`cannon-sfxengine.mp3` 是在 SFX Engine 生成的坦克開砲聲（使用者帳號的第三個生成項目，提示詞：「Create a highly impactful sound effect of a tank firing its main gun, from the perspective of someone sitting on the tank itself.」）。依 SFX Engine 的說明，生成的音效附帶商用授權。

處理：取前 1.94 秒、最後 0.28 秒淡出、降低 1 dB 留峰值空間，轉成 192 kbps MP3。遊戲中以它為主，下面疊一層低通 240 Hz 的合成砲口壓力波補低頻衝擊，再加上原本的閂體後座、復進和車內零件震動聲。敵方開砲也會用同一段錄音，依距離延遲、變悶並把音高壓低。

想換回純合成砲聲：把 `manifest.json` 的 `samples.cannon` 改成空字串。

## 引擎與 M2 機槍錄音

來源是使用者在 2026-12-11 提供的兩段錄音（約 45 秒的坦克引擎聲、M2 機槍聲）。請團隊確認錄音來源與授權；不能用就把 `manifest.json` 裡對應的 `samples` 改成空字串，遊戲會自動退回合成音。

剪輯由 `tools/audio/make_recorded_sfx.py` 完成（`python3 tools/audio/make_recorded_sfx.py 引擎.mp3 機槍.mp3`），44.1 kHz 並統一響度（引擎單聲道、機槍連發保留立體聲）：

| 檔案 | 取自原錄音 | 用途 |
| --- | --- | --- |
| `engine-start.mp3` | 引擎 3–14 秒 | 開局冷車發動；1.5 秒處引擎點著，合成引擎在最後約 2 秒淡入接手怠速 |
| `engine-drive.mp3` | 引擎 15–27 秒 | 停車 1.5 秒以上再起步時播放；從檔內 1.7 秒（油門剛打開前）開始，含換檔 |
| `engine-run.wav` | 引擎 24.4–27 秒 | 巡航循環（交叉淡化接縫，用 WAV 避免 MP3 補白造成循環喀聲）；音高跟著轉速 0.8–1.25 倍 |
| `mg-charge.mp3` | 機槍 0.38–1.90 秒 | 裝填手切到機槍時的兩次拉機柄上膛 |
| `mg-burst.wav` | 機槍 4.50–10.3 秒的兩串連發（18 發、9 發） | 逐發切片：連發第一發、23 段「一發的槍聲＋前幾發的回音」（每段剛好切在下一發之前）、最後一發之後的回音尾巴；切片表在 `manifest.json` 的 `m2Burst` |

機槍每開一槍就播下一段切片，並在下一槍開始的瞬間切掉上一段；停火時接回音尾巴。開槍時間排在一條固定間隔的時間軸上（落後畫面約 30 毫秒，網路玩家約 70 毫秒），所以聲音的節奏永遠等於槍的射速 0.143 秒（與錄音一致），不會因為畫面卡頓或網路快照忽快忽慢而亂掉；每槍底下再墊一層 200 Hz 以下的合成低頻撞擊。彈殼與彈鏈掉落的金屬聲已移除（主機槍和車體機槍都是）。

引擎錄音只在車輛移動時接手；怠速仍以合成引擎為底，錄音層的音量集中在 `web/tank-vehicle-audio.ts` 的 `ENGINE_TAKE`，聽起來太大或太小調那裡即可。

## 爆炸錄音

來源是使用者在 2026-12-12 提供的合輯「40 Free Explosion Sound Effects | No Visuals | Pure Sound Only」（YouTube：https://www.youtube.com/watch?v=T48NsfdOzfw，上傳者標示為免費音效）。請團隊確認授權；不能用就把 `manifest.json` 裡下面四個 `samples` 改成空字串，遊戲會退回合成音。

挑選方式是量測而不是靠耳朵：起音幾乎瞬間、1.5 kHz 以上有爆裂聲、低頻夠重，後面一到兩秒的轟隆尾音（合輯裡很多段是好幾秒持續的悶吼，或是慢慢漲起來的，不像砲彈落地）。剪輯由 `tools/audio/make_explosion_sfx.py` 完成（`python3 tools/audio/make_explosion_sfx.py 合輯.mp3`）：從起音前 20 毫秒開始剪、28 Hz 高通、尾端淡出、峰值 −2 dBFS（原檔壓得很滿，MP3 解碼會超出滿刻度），192 kbps 立體聲 MP3。

| 檔案 | 取自合輯 | 用途 |
| --- | --- | --- |
| `explosion-shell-1.mp3` | 0:06 起 2.9 秒 | 高爆彈落地（`explosion`），最有衝擊感的一段 |
| `explosion-shell-2.mp3` | 0:10 起 2.6 秒 | 高爆彈落地（`explosion-1`），低頻較厚 |
| `explosion-shell-3.mp3` | 0:18 起 1.8 秒 | 高爆彈落地（`explosion-2`），短而脆 |
| `explosion-wreck.mp3` | 5:04 起 6 秒 | 敵車被擊毀殉爆（`wreck-blast`），持續的轟鳴 |

每次高爆彈命中隨機挑三段之一；遠方前線的砲擊也用這三段，加低通、降音高、壓小聲。錄音的動態比合成音大，遊戲裡用 `preferGain`（砲彈 2.5、殘骸 1.7，在 `web/tank-battle-audio.ts`）把響度拉回跟原本合成爆炸差不多；覺得太大或太小調這兩個數字即可。想換別段：改 `tools/audio/make_explosion_sfx.py` 的 `TAKES` 時間後重跑。
