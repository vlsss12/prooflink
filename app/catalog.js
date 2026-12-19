// Public template metadata from the Primus Dev Hub Templates Market.
// These are template identifiers, never DApp credentials. No template is enabled by default.
export const catalog = {
  binance: {
    template: 'ad7d29c8-d820-495a-8bf1-02b8f236a1ae',
    url: 'https://www.binance.com/bapi/accounts/v1/private/vip/vip-portal/vip-fee/vip-programs-and-fees',
    field: 'spotVolume30d',
    path: '$.data.traderProgram.spotTrader.spotVolume30d',
  },
  bitget: {
    template: '4871f96f-10e1-43e1-93f3-2f7ef4d551db',
    url: 'https://www.bitget.com/v1/mix/vip/need',
    field: 'spotVol',
    path: '$.data.spotVol',
  },
  bybit: {
    template: '47be447c-c346-4b99-a837-5954a26c517d',
    url: 'https://www.bybit.com/x-api/s1/loyalty-program/get-vip-detail',
    field: 'spot_txn_volum',
    path: '$.result.vip_info.spot_txn_volum',
  },
  okx: {
    template: 'ec4cabe8-1376-4ca6-946e-431e9d719d4b',
    url: 'https://www.okx.com/v3/users/fee/trading-volume-progress?.*',
    field: 'currentVolume',
    path: '$.data.requirements[1].currentVolume',
  },
}
