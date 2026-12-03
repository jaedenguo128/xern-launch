import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const render = html.match(/  function stkRenderList\(\)\{[\s\S]*?\n  \}/)?.[0];
assert.ok(render, 'Portfolio renderer must be exercised');
const symbols = ['XPPL', 'FERN', 'BTC'];
for (const symbol of symbols) {
  const nodes = {};
  const get = id => nodes[id] ??= {};
  const row = {symbol, name:symbol, price:13};
  const stk = {sel:symbol, rows:[row], hold:{[symbol]:384820}, cost:{[symbol]:5002660}};
  get('stkPortfolioValue').textContent = '5,002,660 Xergs';
  const context = vm.createContext({stk, ORDER:symbols, $:get, teamEsc:String,
    stockNumber:n=>n.toLocaleString('en-US'), curStock:()=>row, stkEst:()=>{}});
  for (const price of [13, 113, 2]) {
    row.price = price;
    vm.runInContext(render + '\nstkRenderList()', context);
    for (const id of ['stkSum','stkHold']) {
      assert.match(get(id).innerHTML, /5,002,660/);
      if (price !== 13) assert.ok(!get(id).innerHTML.includes((price*384820).toLocaleString('en-US')));
    }
    assert.equal(get('stkPortfolioValue').textContent,'5,002,660 Xergs');
  }
}
console.log('Portfolio cost and dividend display survived quote changes for three symbols.');
