# 第三階段場景釋放追蹤

配合[資源歸屬表](scene-resources.md)和[第三階段驗收](performance-plan.md)使用。此工具只放在本機預覽頁，會改寫瀏覽器原型並在建立監聽器和計時器時讀堆疊。不可把這組數據當作效能跑次，亦不可打進正式遊戲。

## 使用

預覽伺服器從 `tools/scene-audit.mjs` 匯入 `installAudit`，在遊戲模組執行前插入下列字串。

```js
const probe = `<script>(${installAudit.toString()})();</script>`;
```

每次在預覽頁以 `window.sceneAudit()` 取得可序列化的獨立快照。計時與取樣程式本身避免透過被測介面註冊監聽器或計時器，可在頁面的動畫回呼中檢查公開 DOM 及經過時間。不要把 URL、操作內容或遊戲私有狀態放進結果。

- 只開一個 iab 遊戲頁，依序暖齊自由練習、高地、村莊，同一頁回大廳 10 秒後取基準。
- 交替三種模式，各輪進場、換職、繼續、離場，回大廳等 10 秒再取快照，共 14 輪。每輪保留完整 JSON。另存進場時的樣本可核對量測是否有效。
- 對照各輪計數與建立來源。若進場後沒有新增 context、所有 GPU 列皆空白或監聽器全程為零，先檢查探針安裝順序，不得用空樣本宣告通過。
- 單元測試使用 `node --test tools/scene-audit.test.mjs`，在隔離的 Node VM 中以瀏覽器替身檢查注入、身分去重、失效、重建、自動移除及計時器。實際頁面驗證須另列。

## 指標與判讀

| 欄位 | 含義及限制 |
| --- | --- |
| contexts、lost | 建立過的 WebGL2 context 數和目前仍處於 lost 狀態的數目。復原後同一 context 繼續計入原編號。 |
| gpuLive、duplicateDeletes | 尚未觀察到 delete 或 context 失效的控制代碼數，以及同一控制代碼重複呼叫 delete 的次數。每輪離場應回到基準，不可累增。 |
| details.gpu | 同一 context 和 kind 的累計。每列滿足 created = deleted + lost + live。deleted 表示觀察到相符的原生刪除呼叫，lost 表示直到 context 失效仍未看到刪除。兩者分開記，不把 lost 算作程式主動清理。 |
| listeners、details.listeners | 以 target、事件名、callback、capture 判定同一註冊。once 在執行回呼前移除，signal 在中止時移除。註冊 id 可追同一筆跨輪存活，若大廳節點重建則以 target、type、capture、once 與 source 的分組數量比較。 |
| attachedListeners | window、document 與頁面上仍連接的節點。檢查大廳多出的同來源項目，特別是每次進場都會新增的全域回呼。 |
| detachedListeners、otherListeners | 已脫離文件的節點，以及無 isConnected 的物件，例如 AbortSignal。因垃圾回收時機不固定，分開列出，不能直接忽略，也不能只憑一次存活就判定洩漏。 |
| timeouts、intervals、details.timers | 主頁面尚未觸發的一次性函式與仍未取消的重複函式。兩種 clear 方法共用識別碼，允許互相取消。 |
| idleCallbacks、details.idle | 獨立追蹤 requestIdleCallback，包含高地預熱和延後的 LOD 工作。執行或取消後移除，識別碼與計時器分開。 |

WebGL2 追蹤涵蓋 Buffer、Framebuffer、Program、Query、Renderbuffer、Sampler、Shader、Sync、Texture、TransformFeedback、VertexArray。使用 WeakMap 關聯實體，累計表只保留計數與編號。監聽器透過 WeakRef 讀取存活目標及回呼，取樣本身可能讓它們多存活至當前任務結束。

範圍限於安裝後主頁面經過攔截介面的動作。未涵蓋 worker、其他 frame、WebGL1、瀏覽器內部配置、事件屬性賦值、字串計時器或動畫回呼。source 是預覽建置的堆疊位置，跨版本時需核對對應模組。實際顯存、延遲刪除、GC 回收與底層驅動釋放無法由 API 呼叫數推算，若要確認最終實體配置仍需獨立量測。

## 離線逐輪複核

```sh
node tools/scene-audit-report.mjs output/qa/phase3-1850/run4 4302
```

報表只適用於本輪固定的「駕駛換裝填手」流程。駕駛開一個外景，換職再依序建立內景及外景，每次離場累計增加三個 context，詳見 `web/tank-role-views.ts`。預覽工具只在大廳出現後保存數據。按檔名中的收件時間排序，以 context 編號檢查每輪新增的紀錄，避免換職時短暫卸載畫面讓回合數重複。每個檔案含當頁全部歷史 context，總計時只取各編號最後一份，並回查先前已結束的紀錄是否變動。

- 第 3 次離場為暖機基準，之後 4–17 必須各有一份，全部回到大廳至少 10 秒。以前三輪中途的樣本輔助檢查，初始頁只記 0。缺少必要樣本時回傳 `incomplete`，退出碼 2。
- 每輪核對失效、重複刪除、閒置回呼與餘額，另按附著範圍、目標、事件、capture、once 和註冊來源做多重集合比較。多一筆同來源的監聽器也會被辨認。若存在差異或欠缺閒置回呼覆蓋，輸出 `review`，退出碼 1。檔案損壞、空明細、重複跑次或摘要與細項矛盾同樣會失敗。
- `met`（退出碼 0）只代表前述計數與快照符合。保留 `cycles[].listenerIds` 供人工查看同一監聽器有無被換掉。程式不會驗證玩家實際操作、地圖順序或視覺結果。

本專案安裝的 Three.js 中，`WebGLRenderer.js` 初始化建立三個暫存 framebuffer，`webgl/WebGLState.js` 初始化建立四張空紋理，`webgl/WebGLProgram.js` 在首次取得 uniforms 或 attributes 才呼叫 deleteShader。這些是理解 context 失效時仍有待清理項目的線索。按種類統計無法把特定控制代碼精確對應到 Three.js 的每個內部物件。
