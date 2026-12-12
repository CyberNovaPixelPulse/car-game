# 未合併工作整合

- 任務：為坦克加入擬真合成音效——行駛（履帶）、引擎、主炮開火、砲塔旋轉、砲彈裝填與裝填手「裝填完畢」通知；第二輪加入戰場音效（敵砲定位、命中、擦過、彈著、殉爆、.50 機槍、維修、風聲、遠方砲擊）；第三輪加入開火後座力、華麗砲口與爆炸特效（`web/tank-battle-effects.ts`、`docs/tank-effects.md`）、車內聲音不經裝甲濾波、退殼滾動聲、裝填手改美式英語。
- 本輪預算：60 分鐘，拆兩個里程碑；2026-11-18 15:15 開始，16:15 截止（Asia/Taipei）。
  - 里程碑一（30 分鐘）：純函式合成器與即時音效圖，接上所有職位。
  - 里程碑二（30 分鐘）：音效開關擴及三個職位、文件、`npm test`、build、離線試聽檔。
- 第五輪（2026-11-18）：駕駛員觀察窗改為髒污玻璃直視鏡風格、彈道改用真實初速、駕駛員車體機槍（對坦克幾乎無傷害）、坦克風化外觀與排氣／履帶揚塵、乘員對話（`web/tank-crew-chatter.ts`）。`npm test` 與 build 通過；E2E（Playwright）依 `AGENTS.md` 未在此執行，彈道變快可能影響既有命中相關測試，列為未驗證。
- 第六輪（2026-12-10）：駕駛座後移 0.25 m（觀察窗與擋泥板在車上的位置不變），渲染鏡頭下俯 13°、水平視角 112°，偵察仍用水平視線與原開口角度。左上角時速表移入車內：觀察窗下方儀表板有三個黃銅框蒸汽式指針錶（時速 km/h＋內圈 MPH、引擎轉速、生命值），指針有阻尼回彈與引擎震動；兩支轉向煞車桿（A／D 拉回對應一側）由戴手套的手握住；左腳煞車、右腳油門踏板（W／S，反向時先踩煞車）。全部只讀快照與本機按鍵（`web/tank-driver-cockpit.ts`），在獨立小場景以自己的燈光疊畫，不改規則。`npm test` 與 build 通過；畫面需人工試玩確認。
- 第七輪（2026-12-10）：觀察窗中間去污、移除窗外兩塊擋泥板；砲手鏡頭以砲耳為圓心隨仰角轉（`GUNNER_CAMERA`），砲管不再往天空飄；砲手 A／D 擺動砲塔；左上共用血量改為隱藏讀數。接著以 Blender（bpy 5.3）重做三台坦克模型：謝爾曼照 M4A4 剖面圖重做比例（車頂 1.86 m、炮塔加高變圓、誘導輪抬高讓履帶呈梯形、.50 機槍防空姿態、車首機槍在副駕駛罩下），四號與虎式修正砲管長度與車長塔。第八輪：砲彈建模（裝填與飛行中）、真實比例的炮塔內部（裝填手畫面）、圖集式開火與爆炸特效。`npm test` 與 build 通過；畫面由使用者自行試玩確認。
- 第九輪（2026-12-11）：機槍曳光改從看得到的槍口飛出（螢幕空間光帶、抵達才有命中效果）；M2HB 以 Blender 重新建模（彈藥箱、彈鏈、拉機柄動畫）；砲手 A／D 改為只轉頭（`turret.look`，快照版本 6）；引擎發動、起步加速、巡航循環與 M2 單發、上膛改用使用者提供的錄音（`tools/audio/make_recorded_sfx.py`）。型別、`npm test` 與 build 通過；畫面與聲音由使用者自行試玩確認。
- 第十輪（2026-12-11）：機槍聲改為逐發播放錄音切片（節奏等於射速、停火接回音尾巴、去掉彈殼聲），射速 0.143 秒；M2 與主炮後座力重做（槍管後座、插座阻尼彈簧、車體懸吊晃動、鏡頭跟著車體晃）；敵方戰術（預判射擊、包夾、躲掩體／換位、被瞄準時閃避、錯開開砲）。`tests/tank-enemies.spec.ts` 的劇本式情境可能因敵車會閃避／換位而需要重新調整。型別、`npm test` 與 build 通過；畫面與聲音由使用者自行試玩確認。
- 工作分支：`dev`；實際來源以 `git rev-parse HEAD` 為準。
- 本輪交付：`web/tank-audio-synth.ts`（不依賴瀏覽器的音色合成）、`web/tank-vehicle-audio.ts`（WebAudio 即時圖與快照邊緣觸發）、`tools/render-audio-preview.ts`（輸出 WAV 試聽）、`docs/tank-audio.md`。
- 音效只讀快照，不改任何遊戲規則或權威狀態。
- 驗證結果：`npm test` 通過、build 通過（既有的大 chunk 警告與本輪無關）。另以 Node 版 WebAudio 離線執行同一份 `TankVehicleAudio`，跑 23 秒腳本（發動→敵砲→擦過→被擊中→加速→轉向→頂牆→轉砲→裝填→開火→退殼→高爆命中與殉爆→機槍→維修），車內與艙外兩種聽位皆無 NaN、峰值不超過滿刻度；此離線環境不在專案依賴內。
- 驗證範圍：`npm test` 與 build。依 `AGENTS.md`，瀏覽器內實際播放只能用 Codex 內建瀏覽器，本輪未做；人工聆聽、語音合成在各瀏覽器的可用性皆列為未驗證。

## 整合 main（2026-12-11）

- 範圍為將乘員鏡頭、裝填與維修、192 高地及 PR 試玩範本集中至一張以 `main` 為目標的 PR。
- 2026-11-22 23:58 開始，2026-11-23 00:28 為第一輪檢查點（台北時間）。
- 工作分支為 `codex/consolidate-current-work`，從已接入 Unreal PastureBlend 的 `b7957e4` 整合。
- 交付為整合草稿 PR、快速檢查、正式建置及內建瀏覽器的正常單人流程。三人實機仍待安排。

## 交付與驗證

- [整合草稿 PR #90](https://github.com/CyberNovaPixelPulse/car-game/pull/90) 以 `main` 為目標，接替 #65、#76 與 #68。
- 以 `12f6cbf` 執行 `npm test` 和 `npm run build`。62 項測試與型別檢查通過，收集 153 項瀏覽器案例。正式建置有套件體積提示。[GitHub verify](https://github.com/CyberNovaPixelPulse/car-game/actions/runs/45041690763)
- 同一建置用內建瀏覽器驗證 192 高地沿主農路達到 100% 占領與勝利，重開回到 `(-110, -75)` 及 0%。駕駛的震動開關可關閉和恢復。暫停切成裝填手後，R 鬆開時保留 47.4%，再按可續裝至主炮就緒。
- 三人三裝置、完整瀏覽器回歸、窄窗校準重疊與受擊混音峰值待驗。歷史證據見[乘員鏡頭](../tank-camera-validation.md)、[裝填手工作站](../tank-loader-validation.md)與 [Unreal 192 高地](../hill192-unreal.md)。

## 192 高地兩段式占領戰（2026-12-12）

- 範圍：[規格 #94](https://github.com/CyberNovaPixelPulse/car-game/issues/94)，工單 #95（A→B 兩段占領與目標介面）、#96（守位範圍、個別射程、矮牆車體掩蔽）、#97（A 失守後反撲與無線電字幕）、#98（從 A 點重來）、#99（樹籬走廊路線與守軍部署）、#100（Blender 寫實掩體）。
- 工作分支：`claude/project-thread-omtqi3`，[PR #101](https://github.com/CyberNovaPixelPulse/car-game/pull/101)（Draft 直到完整驗收）。
- 交付：`web/hill192-level.ts`、`web/occupation-maps.ts`、`web/tank-occupation.ts`、`web/tank-enemies.ts`、`web/tank-core.ts`、`web/hill192-cover*.ts`、`web/hill192-environment.ts`、`public/art/hill192/cover.glb`（`npm run art:cover`）與對應測試。
- 本輪審查修正：反撲字幕方向、矮牆加長至 7 m（路線仍可通行並重建 cover.glb）、導航只細算前 40 m 的掩體、目標物件不再每格重建、畫質切換即時改變掩體距離、文件與詞彙表補齊。
- 預算：審查修正一輪 30 分鐘檢查點。
- 狀態：型別、`npm test` 與 build 通過；依 `AGENTS.md` 未執行 Playwright E2E，畫面、地圖動線與三人實機待內建瀏覽器或使用者試玩確認。
