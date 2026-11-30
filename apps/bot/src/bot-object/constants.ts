// Open できなかった socket や error で切れた socket には close code が無い。異常切断の 1006 として
// GatewayClient に渡し、RESUME で繋ぎ直させる。
export const abnormalCloseCode = 1006;

// 1000・1001 以外で閉じると、Discord は session を残して RESUME を受け付ける。
export const resumableCloseCode = 4000;

// Discord は Upgrade の直後に HELLO を送るので、5 秒届かない socket は見限ってよい。
export const helloTimeout = 5000;

// Pipelines の受け付けは普段 1 秒ほどで、10 秒を超えたのは 2026-10-18〜11-30 の 44,653 件中 55 件（最大
// 302 秒）。遅い送信も後で受け付けられるので、打ち切る期限ではない。
export const slowSendThreshold = 10_000;
