import { hashPin, isValidPinFormat } from '../lib/auth.js';

const pin = process.argv[2] || '';
if (!isValidPinFormat(pin)) {
  console.error('Usage: npm run hash-pin -- <4-digit-PIN>');
  process.exit(1);
}
console.log(hashPin(pin));
