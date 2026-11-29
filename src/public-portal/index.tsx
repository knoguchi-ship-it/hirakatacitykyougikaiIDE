import React from 'react';
import { createRoot } from 'react-dom/client';
import PublicApp from './App';
import { takePublicBoot } from '../utils/publicBoot';
import { setMemberTypeMaster } from '../shared/memberTypeMaster';
import { setMasterOptions } from '../shared/masterOptions';
import '../styles.css';

// 2026-11-29 docs/332 §14.5: doGet の埋め込みは描画の前に 1 回だけ取り出す（StrictMode の effect の二重実行で
// 「1 回目が取り出して消し、2 回目は無い」にならないように）。マスタ・会員種別も描画の前に入れる。
const boot = takePublicBoot();
if (boot) {
  setMemberTypeMaster(boot.settings.memberTypes);
  setMasterOptions(boot.settings.masters);
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <React.StrictMode>
      <PublicApp boot={boot} />
    </React.StrictMode>
  );
}
