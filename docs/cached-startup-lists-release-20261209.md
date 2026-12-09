# 起動時の一覧先行表示

起動高速化PR #57の本番確認で、保存済み中京1Rの表示は8,815→286msとなった。一方、初回の開催一覧通信は10,015ms、当日一覧確定は7,191msかかったため、同じ本番改善依頼の範囲で一覧の保存分先行表示を追加する。

本人・種類・日本時間の当日が一致する一覧の読取コピーを、既存の破棄可能なクラウドcache名前空間に保存する。1コピー上限128Ki文字、既存同一ownerの合計512Ki文字budgetに従う。別owner・別日・未来時刻・破損/不正形式は採用しない。キャッシュ保存に失敗しても取得済み画面を失敗扱いにしない。

当日一覧/過去開催一覧は保存分を表示しながら毎回最新確認する。「保存済み…最新情報を確認中」を明示し、更新失敗も表示して操作を継続できる。認証ゲートは通過必須。初回・別日の初回・キャッシュが消えている場合は従来通りネットワーク取得が必要。キャッシュは新しい価格・確率・予想受付を生成しない。

変更: `listingCache.js`、`useRaceCatalog.js`、Appのdashboard初期化/保存、`RaceDayDashboard.jsx`の更新中表示。DB/migration、API契約、認証/権限、取得ワーカー、予想・購入・結果の正本には変更なし。

検証: `.qa/list-cache-unit.log`（Node306件）、lint/typecheck/build、全画面E2E99件成功（37.4秒、`.qa/list-cache-all-e2e.log`）。本人/日付分離、破損、未来時刻、任意cache保存の失敗、再読込後の通信停止中に一覧を操作、最新応答への切替、API失敗後の一覧保持を確認する。

本番プロジェクト prj_ytsbFkswGlQQpaK3UproeoVyog3X / team_LGD4bsADtX3DZZB6BCo7R9wj。直前版 ab86828 / dpl_8SxRjxF47pmHNcKdwVoNWNGVSwZE。

同一treeのmainをproduction用build→stageしてassetを照合し、同じdeploymentをpromoteする。完了証跡 `.qa/production-startup-performance-release.json` に両PR・公開asset・最終本番測定を記録する。
rollback: `vercel promote https://race-analyzer-8fzlu27i0-team-mj2.vercel.app --yes --scope team-mj2`。読取cacheの利用をやめるだけで、正本データの復旧操作は不要。
