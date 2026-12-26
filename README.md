# 裝備分解圖

用瀏覽器把裝備拆開來看的互動 3D 圖鑑。可以拆解、透視外殼、切剖面，點零件會顯示說明與資料來源。

**線上版**：<https://lushinshang.github.io/equipment-gallery/>

![F-16V Block 70 分解圖](./workspace/items/f-16v-block70/cover.jpg)

## 收錄裝備

| 裝備 | 零件 | 線上頁面 |
| --- | --- | --- |
| F-16V Block 70 戰鬥機 | 21 件 | [開啟](https://lushinshang.github.io/equipment-gallery/items/f-16v-block70/) |
| 康定級飛彈巡防艦（另一個 repo） | 21 項裝備 | [開啟](https://lushinshang.github.io/kangding-3d-lab/kangding_v2.html) |

## 資料可信度

每個零件都標明查證狀態，來源列在頁面下方與各裝備的 `parts.json`。

| 狀態 | 意思 |
| --- | --- |
| 已查證 | 來源明確寫這個型號有這個零件 |
| 同系列資料 | 來源說的是同系列其他型號 |
| 示意，未查證 | 沒有找到來源 |

- 模型是依公開資料製作的外觀示意，零件外形與內部細節不代表實物。
- 不可作為製造、維修或操作依據。
- F-16V 的外形比例參考早期 F-16 的三視圖，沒有和 Block 70 實機照片比對過。

## 在本機執行

需要 Docker。

```bash
docker compose up -d                 # 開啟 http://localhost:5174/
./make.sh f-16v-block70              # 用 Blender 重新建模
./verify.sh f-16v-block70            # 自動驗證
```

每件裝備放在 `workspace/items/<代號>/`：`parts.json` 是零件表與來源，`build.py` 是建模程式。放在別處的作品，在 `workspace/links/` 加一個 `.json` 與同名 `.jpg` 就會出現在首頁。

## 授權

本專案以 [MIT](./LICENSE) 授權。使用的第三方程式（改自 open-3d-skills 的 `explode.js`、three.js、meshoptimizer）授權見 [`licenses.txt`](./workspace/public/licenses.txt)。
