process.env.ORDER_SESSION_FILE = process.env.ORDER_SESSION_FILE || '/tmp/order_sessions_smoke.json';

const assert = require('assert');
const helpers = require('../src/helpers');
const intent = require('../src/intentDetection');

async function main() {
  const shortQuestions = [
    'Cod bisa kak',
    'transfer bisa?',
    'ongkir berapa?',
    '2 box berapa?',
    'testimoni ada?',
    'mau tanya',
  ];

  for (const text of shortQuestions) {
    assert.strictEqual(helpers.shouldSkipOrderFormParsing(text, {}), true, `${text} should skip form parsing`);
    assert.strictEqual(helpers.parseStructuredOrderForm(text, {}), null, `${text} should not parse as order form`);
  }

  const partialOrderSeed = { name: "Rina", street: "Cibinong" };
  for (const text of ["Terimakasih", "makasih kak", "tq min", "tengkyu", "cukup dulu kak", "nanti saya chat lagi", "assalamualaikum"]) {
    assert.strictEqual(helpers.shouldSkipOrderFormParsing(text, partialOrderSeed), true, text + " should skip with partial order seed");
    assert.strictEqual(helpers.parseStructuredOrderForm(text, partialOrderSeed), null, text + " should not reuse stale partial order fields");
    assert.strictEqual(helpers.looksLikeIncomingOrderData(text, partialOrderSeed), false, text + " should not look like incoming order data");
  }

  for (const text of ['makasih mau order 1 box cod', 'thanks ongkir berapa kak']) {
    assert.strictEqual(helpers.shouldSkipOrderFormParsing(text, {}), true, text + ' should skip direct form parsing');
    assert.strictEqual(helpers.parseStructuredOrderForm(text, {}), null, text + ' should not parse as order form');
  }

  const freeOrder = helpers.parseStructuredOrderForm(
    'Nama Rina HP 08123456789 alamat Cibinong Bogor Jawa Barat mau 2 box COD',
    {}
  );
  assert.ok(freeOrder, 'free order should parse');
  assert.strictEqual(freeOrder.name, 'Rina');
  assert.strictEqual(freeOrder.phone, '628123456789');
  assert.strictEqual(freeOrder.street, 'Cibinong Bogor');
  assert.strictEqual(freeOrder.province, 'Jawa Barat');
  assert.strictEqual(freeOrder.package, '2 box');
  assert.strictEqual(freeOrder.payment, 'COD');

  const orderIntent = 'mau 2 box cod';
  assert.strictEqual(helpers.shouldSkipOrderFormParsing(orderIntent, {}), true, 'intent-only order should skip form parser');
  assert.strictEqual(helpers.parseStructuredOrderForm(orderIntent, {}), null, 'intent-only order should not become partial form');
  const prefill = await intent.localPackageOrderPrefill(orderIntent);
  assert.strictEqual(prefill.package, '2 box');
  assert.strictEqual(prefill.payment, 'COD');
  assert.match(intent.localOrderFormReply('', prefill), /Paket: .*2 Box.*Rp 159\.000/i);
  assert.match(intent.localOrderFormReply('', prefill), /Pembayaran: COD/i);

  const missingAddress = helpers.missingStructuredOrderReply(
    ['Alamat Jalan', 'Kecamatan', 'Kab/Kota', 'Provinsi'],
    { name: 'Rina', phone: '628123456789', package: '2 box', payment: 'COD' }
  );
  assert.match(missingAddress, /Boleh lengkapi alamatnya/i);
  assert.match(missingAddress, /Jalan\/no rumah/i);

  console.log('smoke-order-routing: ok');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
