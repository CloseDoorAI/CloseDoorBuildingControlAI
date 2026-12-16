'use strict';

/** 裝置類型 → 種類標籤（前端用來篩選） */
const CATEGORIES = {
  aircon: { id: 'climate', label: '空調' },
  purifier: { id: 'climate', label: '空調' },
  tv: { id: 'media', label: '影音' },
  audio: { id: 'media', label: '影音' },
  vacuum: { id: 'cleaning', label: '清潔' },
  styler: { id: 'clothing', label: '衣物護理' },
  router: { id: 'network', label: '網路' },
  repeater: { id: 'network', label: '網路' },
  modem: { id: 'network', label: '網路' },
  camera: { id: 'security', label: '安全監控' },
  computer: { id: 'computer', label: '電腦' },
};

/** 藍牙裝置依 kind 分：喇叭歸影音，鍵盤滑鼠歸周邊 */
const BLUETOOTH = {
  speaker: { id: 'media', label: '影音' },
  keyboard: { id: 'peripheral', label: '電腦周邊' },
  mouse: { id: 'peripheral', label: '電腦周邊' },
};

const OTHER = { id: 'other', label: '其他' };

function categoryOf(type, kind) {
  if (type === 'bluetooth') return BLUETOOTH[kind] || OTHER;
  return CATEGORIES[type] || OTHER;
}

module.exports = { categoryOf };
