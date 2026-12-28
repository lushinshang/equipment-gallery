# 裝備分解圖

用瀏覽器把裝備拆開來看的互動 3D 圖鑑。可以拆解、透視外殼、切剖面，點零件會顯示說明與資料來源；F-16V 還能在跑道起降、在空中飛行，Model Y 與 Cybercab 可以看行駛與充電時電往哪裡流，Cybercab 還能分成六大塊再合成一台車，星艦可以看起飛、熱分離，以及推進器與上段被發射塔夾回，DGX B200 可以看冷風與資料怎麼走。DGX B200 的 GPU 與電源、Model Y 的電池與車門等零件，還能再拆一層。

本專案由 AI 查詢網路公開資料製作，可能有錯，請以原始來源為準。

**線上版**：<https://lushinshang.github.io/equipment-gallery/>

| F-16V Block 70 | Tesla Model Y | Tesla Cybercab | SpaceX 星艦 V3 | NVIDIA DGX B200 | 康定級飛彈巡防艦 |
| --- | --- | --- | --- | --- | --- |
| [![F-16V Block 70 分解圖](./workspace/items/f-16v-block70/cover.jpg)](https://lushinshang.github.io/equipment-gallery/items/f-16v-block70/) | [![Tesla Model Y 分解圖](./workspace/items/tesla-model-y-2025/cover.jpg)](https://lushinshang.github.io/equipment-gallery/items/tesla-model-y-2025/) | [![Tesla Cybercab 分解圖](./workspace/items/tesla-cybercab/cover.jpg)](https://lushinshang.github.io/equipment-gallery/items/tesla-cybercab/) | [![SpaceX 星艦 V3 分解圖](./workspace/items/starship-v3/cover.jpg)](https://lushinshang.github.io/equipment-gallery/items/starship-v3/) | [![NVIDIA DGX B200 分解圖](./workspace/items/dgx-b200/cover.jpg)](https://lushinshang.github.io/equipment-gallery/items/dgx-b200/) | [![康定級飛彈巡防艦 3D 圖鑑](./workspace/links/kangding.jpg)](https://lushinshang.github.io/equipment-gallery/kangding/kangding_v2.html) |

## 收錄裝備

| 裝備 | 零件 | 線上頁面 |
| --- | --- | --- |
| F-16V Block 70 戰鬥機 | 21 件 | [開啟](https://lushinshang.github.io/equipment-gallery/items/f-16v-block70/) |
| Tesla Model Y（2025 年後） | 24 件，11 項可再拆 | [開啟](https://lushinshang.github.io/equipment-gallery/items/tesla-model-y-2025/) |
| Tesla Cybercab（2026 年起） | 24 件 | [開啟](https://lushinshang.github.io/equipment-gallery/items/tesla-cybercab/) |
| SpaceX 星艦 V3（含發射塔） | 23 件 | [開啟](https://lushinshang.github.io/equipment-gallery/items/starship-v3/) |
| NVIDIA DGX B200 AI 伺服器 | 24 件，14 項可再拆 | [開啟](https://lushinshang.github.io/equipment-gallery/items/dgx-b200/) |
| 康定級飛彈巡防艦 | 21 項裝備，都可再拆 | [開啟](https://lushinshang.github.io/equipment-gallery/kangding/kangding_v2.html) |

## 可以做什麼

| 操作 | 說明 |
| --- | --- |
| 全部拆開、分解 | 一鍵拆開，或拉滑桿控制拆開多少 |
| 拆解內部、收合內部 | DGX B200 有 14 項零件可以再拆成 67 件細部，Model Y 有 11 項、66 件。先點零件，再按說明卡的「拆解內部」；同一種零件有好幾個時，只拆其中一個；左右成對的只拆左側。F-16V、Cybercab 與星艦目前沒有這個功能 |
| 剖面、透視外殼 | 切開外殼，或讓外殼變透明，看內部零件 |
| 顯示／隱藏標籤 | 零件名稱。手機與小視窗預設關閉 |
| 起飛／略過／降落 | F-16V 滑跑、抬頭，離地後收起落架。降落時主輪先著地，再放下機頭。途中按「略過」直接切到飛行或停放 |
| 滾轉、減速板、後燃器 | 飛行時才會出現的動作鈕（F-16V） |
| 行駛、減速回收、充電（快充）、開門展示 | Model Y 與 Cybercab 的情境鈕。光點表示電流方向：橘紅色流出電池，綠色流入電池 |
| 模組化組裝 | Cybercab 的情境鈕。按一次分成前、後、左、右、中央、車頂六塊與四輪，再按一次依序合起來，最後裝車輪 |
| 冷風流向、GPU 互傳、對外網路 | DGX B200 的情境鈕。光點表示冷風或資料的方向；後兩個可以按「反向傳送」「接收資料」換方向。模組化組裝則分成兩個托盤、電源、風扇與硬碟、前飾板，再依序裝回機箱 |
| 起飛、熱分離、推進器夾回、上段夾回、完整飛行 | 星艦的情境鈕。下方字幕是目前步驟與 SpaceX 公布的約略時間，再按一次離開 |
| 拖曳、滾輪、點零件 | 旋轉、縮放、看零件說明 |
| 全部裝備 | 左上角連結，回到首頁 |

康定級的按鈕不同，見它的[操作說明](./kangding/KANGDING_GUIDE.md)。

系統設定「減少動態效果」時，飛機不起伏，雲不移動。按鈕直接切到結果，不播放起降動畫。車輛與伺服器的光點改成靜止的箭頭，模組直接切換成分開或合起來。星艦改成一步一張靜止畫面，按「下一步」前進。

## 資料可信度

F-16V、Model Y、Cybercab、星艦與 DGX B200 的每個零件都標明查證狀態，頁面下方有零件表、資料來源與權利說明，資料存在各裝備的 `parts.json`。康定級的來源列在它的「資料來源」頁。

| 狀態 | 意思 |
| --- | --- |
| 已查證 | 來源明確寫這個型號有這個零件 |
| 同系列資料 | 來源說的是同系列其他型號 |
| 示意，未查證 | 沒有找到來源 |

- 模型是依公開資料製作的外觀示意，零件外形與內部細節不代表實物。
- 不可作為製造、維修或操作依據。
- 飛行動作為示意：主起落架向前收、前起落架向後收、減速板上下對開（最大 60 度）、襟副翼位置，依 Aircraft Information 對 F-16 系列的說明；滾轉時各舵面的偏轉角度與搭配、動畫速度、火焰外觀為示意。
- 起降動作參考 F-16 系列資料。進場攻角 11 度與後燃器起飛（軍用推力的滑跑距離超過跑道一半時使用），依美國空軍 AFI 11-2F-16V3（2013 年版）。著地前打開減速板、著地後保持抬頭減速，依美國空軍 F-16C 事故調查報告（2011）。襟副翼最多放下 20 度，依 Aircraft Information。
- 動畫簡化了進場姿態，直接把 11 度攻角當成機身抬頭角度。起飛抬頭 10 度、起降時間與速度、跑道外觀為示意。
- Model Y 的長寬高、軸距與前後懸依 Tesla 車主手冊；曲面、內部形狀、車速、光點速度與數量、前後馬達的電力分配、開門角度為示意。外形完成後，曾和 Tesla 緊急應變手冊的側視、俯視線圖比對輪廓。零件表由本站自行整理，不是官方 BOM。66 件細部零件中，55 件的存在依 2025 年後 Model Y 的維修手冊等來源，2 件依同系列資料，9 件為示意；細部的形狀都是示意。後驅動單元照 3DU 版本繪製，台灣版用哪一種沒有確認。
- Cybercab 的零件位置主要依 Tesla 緊急應變手冊（2026-11-20 版）的線圖，長寬高依媒體轉述的訂購頁。軸距沒有查到官方數字，約 2.88 公尺是從線圖量出的估計值。模組的分法依媒體整理的產線參觀，零件歸屬、合成順序、開門角度與車速為示意；自駕電腦的位置沒有查到。
- 星艦的全高、直徑與引擎數依 SpaceX；細部位置參考 spacecraft-models 的非官方尺寸整理（照片估算）；發射塔、發射台、儲槽分界與內部形狀為示意。動畫的步驟與時間依 SpaceX 第 16 次飛行公布的約略時間，不是實測；高度、距離、速度與塔臂角度為示意。那次降落有一具推進器中央引擎失效，動畫演的是正常順序。
- DGX B200 的尺寸與零件數量依 NVIDIA 使用手冊與規格表，零件位置依手冊的配置圖估算，顏色參考規格表封面。電路板線路、鰭片數量、中介背板與導風罩的形狀、PCIe 交換晶片的確切位置、光點路徑與組裝順序為示意。前後風向依 NVIDIA 對 DGX H100 的說明；PCIe 訊號中繼晶片依媒體拍到的 HGX B200 基板。67 件細部零件中，22 件的存在有來源；其餘 45 件是依一般構造繪製的示意，例如電源、硬碟、熱管與風扇馬達的內部，不代表實際的內部設計。
- F-16V 的外形比例參考早期 F-16 的三視圖，沒有和 Block 70 實機照片比對過。

## 在本機執行

需要 Docker。

```bash
docker compose up -d                 # 開啟 http://localhost:5174/
./make.sh f-16v-block70              # 用 Blender 重新建模
./verify.sh f-16v-block70            # 自動驗證
```

每件裝備放在 `workspace/items/<代號>/`：`parts.json` 是零件表與來源，`build.py` 是建模程式。飛行與動作是選填，寫在 `parts.json` 的 `scene` 與 `motions`。要加起降，再填 `motions.runway`。零件要能再拆一層，在該零件填 `details`。車輛或伺服器的情境填 `drive`，火箭發射與回收填 `launch`，三者擇一。康定級是較早的作品，有自己的程式與環境，放在 [`kangding/`](./kangding/README.md)：

```bash
cd kangding/docker-3d-lab
docker compose up -d                 # 開啟 http://localhost:5173/kangding_v2.html
./verify.sh                          # 自動驗證，約 4 分鐘
```

本機的首頁（5174）連不到康定級，康定級的「全部裝備」在本機也回不到首頁，合併後的網站才互相連得到。推送到 `main` 後，GitHub Actions 會用 `build-site.sh` 把兩邊組成一個網站。

放在別處的作品，在 `workspace/links/` 加一個 `.json` 與同名 `.jpg` 就會出現在首頁。

## 授權

本專案自己的程式與模型以 [MIT](./LICENSE) 授權。裝備名稱、商標，以及來源文件的文字和圖片屬於各權利人，不在 MIT 授權範圍內。

這是個人製作的非官方專案，與 Tesla、SpaceX、NVIDIA、Lockheed Martin、各國軍方和其他權利人沒有合作或授權關係。列出來源是為了讓人查證，不代表已取得授權。權利人或讀者有疑慮，請到 [Issues](https://github.com/lushinshang/equipment-gallery/issues) 提出；收到權利人通知，會先下架有疑慮的內容再確認。

使用的第三方程式（改自 open-3d-skills 的 `explode.js`、three.js、meshoptimizer、three-mesh-bvh）授權見 [`licenses.txt`](./workspace/public/licenses.txt)。
