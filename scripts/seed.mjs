import { LedgerStore } from '../server/store.mjs';

const store = new LedgerStore();
store.reset();
console.log('Seeded fresh Midnight + Cardano demo state at server/data/ledger-state.json');
console.log('Demo patient hint:', store.state.offchain.demo_patient_hint);
