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
  computer: { id: 'computer', label: '電腦' },
};

const OTHER = { id: 'other', label: '其他' };

function categoryOf(type) {
  return CATEGORIES[type] || OTHER;
}

module.exports = { categoryOf };
