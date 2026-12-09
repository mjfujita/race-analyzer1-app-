# 起動・レース表示の読み込み改善

目的は、起動時の不要な読み込みとレース詳細の通信待ちを減らすこと。ユーザーの本番対応依頼に基づき、実装・回帰確認・PR/main・stage照合・本番反映・実画面の再測定まで実施する。

変更前の本番Chrome UI測定（各1回、通信/CPU制限なし、ブラウザ操作のオーバーヘッド込み）: 再読込→画面枠1,413ms、当日一覧確定5,287ms、読み込み済み開催一覧を開く301ms、中京1R詳細8,815ms。新規キャッシュのスマホやサーバーcold起動の性能保証ではない。

## 変更と完成条件

- 各分析画面はReact.lazy/Suspenseで必要時に取得する。画面読み込み中も共通ナビを保持する。分割画面の通信失敗時はエラーと再読込を表示し、共通ナビで別画面へ戻れる。
- PACI SQLite/WASMは起動時には読み込まず、別画面を開いたときに取得する。過去開催一覧のAPIも一覧またはデータ管理を開いたときに取得する。
- 本人・開催日・レースが一致する保存済みレースを先に表示し、最新情報を背景で取得する。更新中/失敗を明示し、既存の同期ボタンから再試行できる。新しい出走馬情報・条件も最新応答から反映する。
- 初めて取得した応答を同期フックへ渡し、表示直後の同じGET/データ適用の重複を省く。同一レースの開き直しでも背景更新し、古い要求の応答は現在の画面へ混ぜない。
- サーバーの独立したメタデータ・全履歴・台帳列・受付記録を並列で取得する。訂正の依存順、本人/開催/レース検証、件数上限は維持する。
- create-onlyの履歴・メタ・開催索引ファイルだけを、Vercelプロセス内の上限32MiB/256件のLRUに再利用する。新しいファイルの一覧、認証、端末承認、台帳、受付、利用中通知、欠損/エラーはキャッシュしない。別ownerのパスを共有しない。返却はJSONコピーで呼出側の変更がキャッシュを汚染しない。

初期entry JSは1,027,664 bytes/gzip299,169 bytesから598,222 bytes/gzip176,816 bytesへ減少。圧縮後約41%削減（分割後の総コード量が同じ割合で減るという意味ではない）。

## 影響と検証

DB/schema/migration、保存形式、APIの要求/応答契約、認証/権限、予想計算式、取得ワーカー、実際の購入・決済には変更なし。全履歴の検証を省略せず、登録済みグループと保存予想・結果を保持する。サーバーcacheはプロセス終了で消えるためcold時は再取得する。

検証ログ: `.qa/startup-unit-final.log`（Node303件）、`.qa/startup-lint-final.log`、`.qa/startup-typecheck-final.log`、`.qa/startup-build-final.log`、`.qa/startup-all-e2e-final.log`。
新規検証: 同じimmutableファイルの同時要求合流・返却コピー・別owner分離、欠損/破損の再試行、利用中通知と受付記録の鮮度、メモリ上限、並列読込後の応答一致、起動中のPACI/開催一覧非取得、初回detail要求1回、背景要求が止まっても保存済みレースを表示、最新条件への更新、失敗/再試行。既存の予想/結果/購入記録・グループ登録・100円試算・390px幅も回帰確認する。

全体E2E初回は96件中2件で画面クリック待ちが失敗し、該当を含む関連22件の再試験は成功。復旧表示の検証を加えた最終全体E2Eは97件すべて成功（35.4秒）。

## 本番反映と復旧

変更前main: b32911d029c86f3ce3068ff9a56f2f0c4d5cacaa / deployment dpl_3sHpLJ8AyDzfdYNM66dwkHVTSK4C。
プロジェクト prj_ytsbFkswGlQQpaK3UproeoVyog3X / team_LGD4bsADtX3DZZB6BCo7R9wj。

mainとテスト済みtreeの一致確認後、`vercel build --prod` と `vercel deploy --prebuilt --prod --skip-domain` でstage。配信asset照合後に同じdeploymentをpromoteし、公開URLと遅延chunkのHTTP/ハッシュ、本番でのレース表示、認証、エラーを確認する。証跡は `.qa/production-startup-performance-release.json`。

rollback: `vercel promote https://race-analyzer-79q7t3vnn-team-mj2.vercel.app --yes --scope team-mj2`。データの削除やmigrationの巻き戻しは不要。
