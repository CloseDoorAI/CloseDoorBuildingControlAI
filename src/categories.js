'use strict';

/**
 * 設備種類：面板上「依種類」標籤的分組。
 * 驅動的 type 對應到一個種類；config/devices.json 可用 "category" 覆寫單一裝置。
 */
const CATEGORIES = [
  { key: 'climate', label: '空調與空氣', types: ['aircon', 'purifier'] },
  { key: 'media', label: '影音', types: ['tv', 'audio'] },
  { key: 'cleaning', label: '清潔', types: ['vacuum'] },
  { key: 'laundry', label: '衣物護理', types: ['styler'] },
  { key: 'network', label: '網路', types: ['router', 'modem', 'repeater'] },
  { key: 'other', label: '其他', types: [] },
];

function categoryOfType(type) {
  return (CATEGORIES.find((c) => c.types.includes(type)) || CATEGORIES[CATEGORIES.length - 1]).key;
}

function isCategory(key) {
  return CATEGORIES.some((c) => c.key === key);
}

/** 給前端的種類清單（依固定順序） */
function listCategories() {
  return CATEGORIES.map(({ key, label }) => ({ key, label }));
}

module.exports = { categoryOfType, isCategory, listCategories };
