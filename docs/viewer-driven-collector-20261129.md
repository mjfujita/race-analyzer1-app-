# サイト利用時だけ取得する運用

目的: ChromeでRace Analyzerを開いている間だけMacのJRDB取得を行い、閉じている間のブラウザ常駐を止める。

## 変更と影響

- 既存の認証済みGET同期に利用通知を付け、本人専用Storageの固定1ファイルを更新する。有効期限2分。未認証・別ユーザー・異なるoriginは通知不可。
- collector専用POSTは利用状態を読むだけで延長しない。閉じた後は進行中の巡回完了後にブラウザとNodeプロセスを終了する。
- LaunchAgentはRunAtLoad/KeepAliveを無効、StartIntervalを30秒にする。サイト未使用時は短いAPI確認だけを行う。
- DB、migration、RLS、認証方式、購入記録、観測履歴に変更なし。通知ファイルだけ更新可能にし、他の履歴は追記方式を維持。
- 閉じている時間の観測は取らない。次の起動時に公開済みデータを補完し、過去時点の観測を偽装しない。
- 通信不能・認証失効・Chromeのタブ休止時も利用通知が切れれば停止する。起動後の定期同期で再開。

## 検証

- Node全テスト、Python全テスト、lint、型チェック、ビルド。
- ブラウザからの実際のGET→サーバーハンドラー→私有Storage相当→ワーカー確認→ブラウザ起動・終了を、架空データと加速時計で検証。
- 2タブ中1つを閉じても継続、全タブ終了で停止、通信失敗時停止、手動onceの互換、待機中pendingデータ保持。
- 端末認証の回帰、PC/スマホの利用待ち・通信失敗・読込中・空状態を確認。
- 本番のJRDB取得・実Storage往復は、反映後の確認対象。

## 反映順と復旧

本番反映は明示承認後に行う。Web/APIを先に反映し、Mac設定・plist・installation.jsonを0700の退避先へ0600でコピーしてから新ワーカーをインストールする。既存の専用headless shell・30分周期のブラウザ交換を維持する。

Web公開元は本番 `ae4dd88fde1edecea945b6ab078aca89dfcf3019`。別作業の未公開グループUI変更を公開候補へ混入させない。

反映前Web: `dpl_AUAh6cVH8CpGGmeYqNBFX5JmorVy` / `https://race-analyzer-h77w5o8c7-team-mj2.vercel.app`。
Mac反映前runtime: `~/Library/Application Support/RaceAnalyzer/runtime/20261129T143431Z`（0973915）。

復旧は新LaunchAgentをbootoutし、退避した設定・plist・installation.jsonを戻してbootstrapする。必要ならWebも上記の元デプロイへ戻す。研究DB・観測・購入記録・プロファイルは削除しない。
