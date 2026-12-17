'use strict';

/**
 * 驅動目錄：config/devices.json 的 "driver" 欄位對應到這裡的名稱。
 * 要接上真實裝置時，新增一個繼承 DeviceDriver 的類別並在此註冊，
 * 再把設定檔裡的 driver 從 "mock:xxx" 改成新名稱即可。
 */
const drivers = {
  'mock:lg-vacuum': require('./mock/lg-vacuum'),
  'mock:lg-styler': require('./mock/lg-styler'),
  'mock:benq-tv': require('./mock/benq-tv'),
  'mock:wifi-router': require('./mock/wifi-router'),
  'mock:philips-purifier': require('./mock/philips-purifier'),
  'mock:panasonic-ac': require('./mock/panasonic-ac'),
  'mock:cht-modem': require('./mock/cht-modem'),
  'mock:asus-repeater': require('./mock/asus-repeater'),
  'mock:pc-audio': require('./mock/pc-audio'),
  'ip-camera': require('./mock/ip-camera'),
  'mock:computer': require('./mock/computer'),
  'mock:cht-mod': require('./mock/cht-mod'),
  bluetooth: require('./mock/bt-device'),
};

function registerDriver(name, DriverClass) {
  if (drivers[name]) throw new Error(`驅動名稱重複：${name}`);
  drivers[name] = DriverClass;
}

function getDriverClass(name) {
  const DriverClass = drivers[name];
  if (!DriverClass) {
    throw new Error(`找不到驅動「${name}」，可用的有：${Object.keys(drivers).join(', ')}`);
  }
  return DriverClass;
}

function listDrivers() {
  return Object.keys(drivers);
}

module.exports = { registerDriver, getDriverClass, listDrivers };
