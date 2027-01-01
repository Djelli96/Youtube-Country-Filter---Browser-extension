// Checks the helpers in extension/common.js without a browser.
import vm from 'vm'; import fs from 'fs'; import assert from 'assert/strict';
const src = fs.readFileSync(new URL('../extension/common.js', import.meta.url), 'utf8');
const {lfChannelKey, lfChannelPath, lfScriptTest, lfRegionCodes, lfNames} = vm.runInNewContext(
  src + ';({lfChannelKey, lfChannelPath, lfScriptTest, lfRegionCodes, lfNames})', {URL, Intl});
const id = 'UC' + 'aB3_-'.repeat(4) + 'xy';
const keys = [
  ['/@Name/videos', '@name'], ['https://www.youtube.com/@Name?x=1', '@name'], ['youtube.com/@Name', '@name'], ['@Name', '@name'],
  ['/channel/' + id, 'channel/' + id], ['/c/Foo', 'c/foo'], ['/user/Foo/about', 'user/foo'], ['/@%E0%A4%85%E0%A4%AC', '@अब'],
  ['https://example.com/@Name', null], ['/watch?v=x', null], ['/channel/short', null], ['/@%zz', null], ['', null]
];
for (const [input, want] of keys) assert.equal(lfChannelKey(input), want, input);
assert.equal(lfChannelPath('@अब'), '/@%E0%A4%85%E0%A4%AC');
const hit = (text, ...cc) => lfScriptTest(cc)(text);
assert.ok(hit('नमस्ते दोस्तों', 'IN'));
assert.ok(hit('Những điều thú vị', 'VN'));
assert.ok(hit('Nh\u01b0\u0303ng \u0111ie\u0302\u0300u thu\u0301 vi\u0323'.normalize('NFD'), 'VN'), 'decomposed Vietnamese');
assert.ok(hit('สวัสดีครับ', 'TH'));
assert.ok(!hit('สวัสดีครับ', 'IN'), 'script of a country that is not blocked');
assert.ok(!hit('Așa că a plecat după masă până la țară', 'VN'), 'Romanian');
assert.ok(!hit('Đorđe i Đurđa dođoše', 'VN'), 'Croatian/Serbian');
assert.ok(!hit('Ẹ kú àárọ̀ ọ̀rẹ́ mi ọkùnrin', 'VN'), 'Yoruba');
assert.ok(!hit('฿฿฿ 500 ฿', 'TH'), 'currency sign');
assert.ok(!hit('ಠ_ಠ', 'IN'), 'emoticon');
assert.ok(!hit('नमस्ते दोस्तों'), 'nothing blocked');
assert.ok(lfRegionCodes().includes('VN') && !lfRegionCodes().includes('VD'));
assert.deepEqual([...lfNames('@a', {id: 'channel/x', h: '@a'})], ['@a', 'channel/x']);
console.log('ok   unit tests');
