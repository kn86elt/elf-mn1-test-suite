const CATEGORIES = ['display', 'audio', 'demo'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined) node.append(child);
  return node;
}

export class HelpView {
  constructor({ root, i18n, tests, getEnvironment }) {
    this.root = root;
    this.i18n = i18n;
    this.tests = tests;
    this.getEnvironment = getEnvironment;
    this.backdrop = null; // only without showModal()
    if (typeof this.root.showModal === 'function') {
      this.root.addEventListener('click', (event) => {
        if (event.target === this.root) this.close();
      });
    } else this.replaceModal();
  }

  /** Older browsers: the open attribute and an own backdrop stand in for the modal dialog. */
  replaceModal() {
    this.backdrop = el('div', { class: 'help-backdrop', hidden: '', onclick: () => this.close() });
    this.root.before(this.backdrop);
    window.addEventListener('keydown', (event) => {
      if (!this.isOpen || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation(); // Escape would also end the test
      this.close();
    }, true);
  }

  get isOpen() { return this.root.hasAttribute('open'); }

  close() {
    if (!this.isOpen) return;
    if (this.backdrop) {
      this.root.removeAttribute('open');
      this.backdrop.hidden = true;
    } else this.root.close();
  }

  open() {
    if (this.isOpen) return;
    if (this.backdrop) {
      this.root.setAttribute('open', '');
      this.backdrop.hidden = false;
    } else this.root.showModal();
  }

  show(testId = null) {
    const content = el('div', { class: 'help-scroll' },
      this.renderOperations(),
      this.renderTests(),
      this.renderUtilities(),
      this.renderNotes(),
      this.renderDeviceInfo());
    const close = el('button', { type: 'button', class: 'help-close', onclick: () => this.close() }, '閉じる');
    this.root.replaceChildren(el('header', { class: 'help-header' }, el('h1', {}, 'ヘルプ'), close), content);
    this.root.scrollTop = 0;
    this.open();
    if (testId) {
      requestAnimationFrame(() => {
        const target = this.root.querySelector(`[data-test-id="${CSS.escape(testId)}"]`);
        if (!target) return;
        target.classList.add('help-highlight');
        const scroller = this.root.querySelector('.help-scroll');
        const scrollerTop = scroller.getBoundingClientRect().top;
        scroller.scrollTop += target.getBoundingClientRect().top - scrollerTop;
      });
    }
  }

  renderOperations() {
    const rows = [
      ['次へ', 'タップ・クリック、↓、下フリック、ホイール下（Demo では終了）'],
      ['戻る', '↑、上フリック、ホイール上'],
      ['次・前の項目へ', '→・←'],
      ['操作パネル', 'ダブルタップ、長押し、I、Space（Display）'],
      ['再生・停止', 'Enter、再生ボタン（Audio・D11・M02）'],
      ['自動実行', '操作パネルのチェック（Audio）。再生が終わると次へ進みます'],
      ['外観', '操作パネルのボタン（Audio）。メーターとスコープの見た目を選びます。動きが遅いときは、描画を軽量にしてください'],
      ['終了', 'Esc、終了ボタン'],
      ['ヘルプ', '?、H'],
    ];
    const table = el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, '場面'), el('th', {}, '操作'))),
      el('tbody', {}, rows.map(([name, operation]) => el('tr', {}, el('th', { scope: 'row' }, name), el('td', {}, operation)))));
    return el('section', {}, el('h2', {}, '操作'), table,
      el('p', {}, 'Demo（チェッカーボード）: タップ・Space でボールの材質を切り替えます。一巡すると次の種類のデモに変わります。Shift＋Space で逆順、. で1コマ進める、R で最初に戻ります。「自動進行」をチェックすると、10 秒ごとに切り替わります。ボールサイズ調整は、ダブルクリックで初期値に戻ります。'),
      el('p', {}, 'Audio: スコープをタップ・クリックすると、位相（PHASE）と波形（WAVE）が切り替わります。'));
  }

  renderTests() {
    return el('section', {}, el('h2', {}, 'テストの見かた'), CATEGORIES.map((category) => {
      const tests = this.tests.filter((test) => test.category === category);
      if (!tests.length) return null;
      const watchTitle = category === 'audio' ? '気になる聞こえ方' : '気になる見え方';
      return el('section', { class: 'help-category' },
        el('h3', {}, this.i18n.categories[category]),
        tests.map((test) => {
          const text = this.i18n.tests[test.id];
          return el('article', { class: 'help-test', 'data-test-id': test.id },
            el('h4', {}, `${test.id} ${text.name}`),
            el('p', {}, text.guide),
            el('h5', {}, watchTitle),
            el('p', {}, text.watch));
        }));
    }));
  }

  renderUtilities() {
    const u = this.i18n.utilities;
    const rows = u.help5.split('\n').map(line => {
      const [keys, action] = line.split('　');
      return el('tr', {}, el('th', { scope: 'row' }, keys), el('td', {}, action));
    });
    return el('section', {}, el('h2', {}, u.title),
      el('p', { 'data-test-id': 'U01' }, u.help1), el('p', { 'data-test-id': 'U02' }, u.help2),
      el('p', {}, u.help3), el('p', {}, u.help4), el('table', {}, el('tbody', {}, rows)),
      el('p', { class: 'terms' }, u.help7), el('p', { class: 'terms' }, u.help8),
      el('article', { 'data-test-id':'U03' }, el('h3', {}, u.U03),
        ...[...u.signalHelp, u.signalHelpWeb].map(line=>el('p', {}, line))),
      el('table', {}, el('tbody', {}, u.signalKeys.map(line=>{
        const [keys,action]=line.split('　');
        return el('tr', {}, el('th', {scope:'row'}, keys), el('td', {}, action));
      }))));
  }

  renderNotes() {
    return el('section', {}, el('h2', {}, 'ご注意'),
      el('ul', {},
        el('li', {}, '目で見て、耳で聴いて確かめるためのアプリです。測定や合否の判定はしません。結果は記録しません。'),
        el('li', {}, '色や明るさは、OS やブラウザの設定（HDR、カラープロファイル、ズーム）でも変わります。ブラウザのズームは 100% にしてください。'),
        el('li', {}, '音量は下げてから始め、少しずつ上げてください。メーターやスコープは、アプリが出している音の信号を表示したもので、スピーカーから出た音を測ったものではありません。'),
        el('li', {}, '全画面にできるブラウザでは、Display は全画面で始まります。Demo は「全画面」のチェックで選べます。Audio はそのままの画面で始まります。')));
  }

  renderDeviceInfo() {
    const env = this.getEnvironment();
    const pixel = env.canvas ? (env.canvas.exact ? '1:1' : '近似') : '—';
    const audio = env.audio?.state === 'not-started'
      ? '未開始'
      : `${env.audio?.sampleRate ?? '—'} Hz ・ ${env.audio?.destinationChannels ?? '—'}ch`;
    const rows = [
      ['ブラウザ', env.userAgent],
      ['画面', `${env.screen.width}×${env.screen.height} ・ 拡大率 ${env.screen.devicePixelRatio}`],
      ['全画面', env.fullscreen ? '使える' : '使えない'],
      ['画素の対応', pixel],
      ['音声', audio],
    ];
    return el('section', {}, el('h2', {}, '端末の情報'),
      el('details', {}, el('summary', {}, '端末の情報を表示'),
        el('dl', { class: 'help-device' }, rows.flatMap(([name, value]) => [el('dt', {}, name), el('dd', {}, value)]))));
  }
}
