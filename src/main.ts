import plugin from '../plugin.json';
import styleText from './styles.scss';

declare var editorManager: any;
declare var acode: any;

type MinimapPosition = 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left';
type MinimapRenderMode = 'blocks' | 'text';
type MinimapVisibilityMode = 'always' | 'button';

interface MiniMapSettings {
  position: MinimapPosition;
  renderMode: MinimapRenderMode;
  offsetX: number;
  offsetY: number;
  size: number; // percent
  visibilityMode: MinimapVisibilityMode;
  smartThemeDetection: boolean;
}

const DEFAULT_SETTINGS: MiniMapSettings = {
  position: 'top-right',
  renderMode: 'blocks',
  offsetX: 15,
  offsetY: 0,
  size: 100,
  visibilityMode: 'always',
  smartThemeDetection: true
};

type AnyEditor = any;

class MiniMap {
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly slider: HTMLDivElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly editor: AnyEditor;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onWindowResize: () => void;

  private resizeObserver: ResizeObserver | null = null;
  private raf = 0;
  private dragging = false;
  private activePointerId: number | null = null;
  private destroyed = false;
  private pendingScrollTop: number | null = null;
  private scrollApplyRaf = 0;
  private lastPointerClientY: number | null = null;
  private dragMetrics: { viewportHeight: number; contentHeight: number; drawHeight: number } | null = null;
  private position: MinimapPosition;
  private renderMode: MinimapRenderMode;
  private settingsOffsetX = 15;
  private settingsOffsetY = 0;
  private sizePercent = 100;
  private visible = true;
  private pollTimer: number | null = null;
  private scrollTarget: HTMLElement | null = null;
  private onScroll: (() => void) | null = null;
  private aceSession: any = null;
  private aceRenderer: any = null;
  private aceHandlers: Array<{ target: any; event: string; fn: (...args: any[]) => void }> = [];
  private tokenColorCache = new Map<string, string>();
  private lastThemeKey = '';
  private domLineColorCache = new Map<number, Array<{ text: string; color: string }>>();
  private cmLanguage: any = null;
  private cmLezerHighlight: any = null;
  private cmTagColorCache = new Map<string, string>();
  private lastDocLen = -1;
  private lastDocLines = -1;
  private parseBudgetMs = 0;

  // Smart theme detection
  private smartThemeEnabled = true;
  private knownTokenColors = new Map<string, string>(); // base token type -> color
  private predictedTokenColors = new Map<string, string>(); // predicted colors for unknown tokens
  private colorPalette: Array<{ tokenType: string; color: string; luminance: number }> = [];
  private paletteBuilt = false;

  constructor(editor: AnyEditor, position: MinimapPosition, renderMode: MinimapRenderMode, offsetX: number, offsetY: number, sizePercent: number, smartThemeDetection: boolean = true) {
    this.editor = editor;
    this.position = position;
    this.renderMode = renderMode;
    this.settingsOffsetX = offsetX;
    this.settingsOffsetY = offsetY;
    this.sizePercent = sizePercent;
    this.smartThemeEnabled = smartThemeDetection;

    this.root = document.createElement('div');
    this.root.className = 'acode-minimap';
    this.setPosition(position);

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'acode-minimap__canvas';

    this.slider = document.createElement('div');
    this.slider.className = 'acode-minimap__slider';

    this.root.append(this.canvas, this.slider);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('MiniMap: canvas 2D context unavailable');
    this.ctx = ctx;

    this.onPointerDown = (e) => this.handlePointerDown(e);
    this.onPointerMove = (e) => this.handlePointerMove(e);
    this.onPointerUp = (e) => this.handlePointerUp(e);
    this.onWindowResize = () => this.scheduleRender();

    this.mount();
    this.bind();
    this.scheduleRender();
    setTimeout(() => this.scheduleRender(), 100);
    setTimeout(() => this.scheduleRender(), 400);
    setTimeout(() => this.scheduleRender(), 1000);
  }

  public getEditor(): AnyEditor { return this.editor; }

  public setPosition(position: MinimapPosition): void {
    this.position = position;
    this.root.classList.toggle('acode-minimap--top-right', position === 'top-right');
    this.root.classList.toggle('acode-minimap--bottom-right', position === 'bottom-right');
    this.root.classList.toggle('acode-minimap--top-left', position === 'top-left');
    this.root.classList.toggle('acode-minimap--bottom-left', position === 'bottom-left');
    this.applyOffsets();
  }

  public setRenderMode(mode: MinimapRenderMode): void {
    if (this.renderMode === mode) return;
    this.renderMode = mode;
    this.scheduleRender();
  }

  public setOffsets(offsetX: number, offsetY: number): void {
    this.settingsOffsetX = Math.max(0, Math.min(200, Math.round(Number(offsetX) || 0)));
    this.settingsOffsetY = Math.max(0, Math.min(200, Math.round(Number(offsetY) || 0)));
    this.applyOffsets();
  }

  public setSizePercent(sizePercent: number): void {
    const next = Math.max(50, Math.min(200, Math.round(Number(sizePercent) || 100)));
    if (next === this.sizePercent) return;
    this.sizePercent = next;
    this.scheduleRender();
  }

  public setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.root.style.display = visible ? '' : 'none';
    if (visible) this.scheduleRender();
  }

  public setSmartThemeDetection(enabled: boolean): void {
    if (this.smartThemeEnabled === enabled) return;
    this.smartThemeEnabled = enabled;
    if (enabled) {
      this.buildColorPalette();
      this.predictUnknownTokenColors();
    } else {
      this.predictedTokenColors.clear();
    }
    this.scheduleRender();
  }

  private applyOffsets(): void {
    const x = this.settingsOffsetX;
    const y = this.settingsOffsetY;
    const isLeft = this.position.includes('left');
    const isBottom = this.position.includes('bottom');
    this.root.style.left = isLeft ? `${x}px` : 'auto';
    this.root.style.right = isLeft ? 'auto' : `${x}px`;
    this.root.style.top = isBottom ? 'auto' : `${y}px`;
    this.root.style.bottom = isBottom ? `${y}px` : 'auto';
  }

  private getEditorManagerSafe(): any {
    try {
      return (typeof editorManager !== 'undefined' && editorManager) || acode.require('editorManager');
    } catch {
      return (typeof editorManager !== 'undefined' && editorManager) || null;
    }
  }

  private getContainer(): HTMLElement | null {
    if (this.isAce()) {
      return this.editor?.container || this.getEditorManagerSafe()?.container || null;
    }
    if (this.isCodeMirror()) {
      return this.editor?.dom || this.editor?.scrollDOM?.parentElement || this.getEditorManagerSafe()?.container || null;
    }
    const em = this.getEditorManagerSafe();
    return this.editor?.container || this.editor?.dom || em?.container || null;
  }

  private isCodeMirror(): boolean {
    return !!((this.editor?.state?.doc) && (this.editor?.scrollDOM || this.editor?.dom || this.editor?.dispatch));
  }

  private isAce(): boolean {
    return !!(this.editor?.session && this.editor?.renderer);
  }

  private getScrollElement(): HTMLElement | null {
    if (this.isAce()) return this.editor.renderer?.scroller || this.editor.container || this.editor.renderer?.container || null;
    if (this.isCodeMirror()) return this.editor.scrollDOM || this.editor?.dom?.querySelector?.('.cm-scroller') || null;
    const container = this.getContainer();
    if (!container) return null;
    const candidates = Array.from(container.querySelectorAll('.cm-scroller, .ace_scroller, .editor-scrollable')) as HTMLElement[];
    return candidates[0] || container;
  }

  private mount(): void {
    const container = this.getContainer();
    if (!container) return;
    const style = window.getComputedStyle(container);
    if (style.position === 'static') container.style.position = 'relative';
    if (this.root.parentElement !== container) container.appendChild(this.root);
    this.applyOffsets();

    this.root.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('resize', this.onWindowResize);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleRender());
      this.resizeObserver.observe(container);
      const scrollEl = this.getScrollElement();
      if (scrollEl && scrollEl !== container) this.resizeObserver.observe(scrollEl);
    }
  }

  private bind(): void {
    const scrollEl = this.getScrollElement();
    this.scrollTarget = scrollEl;
    if (scrollEl) {
      this.onScroll = () => {
        this.updateSlider();
        // Avoid expensive full re-render while user is dragging the minimap.
        if (!this.dragging) this.scheduleRender();
      };
      scrollEl.addEventListener('scroll', this.onScroll, { passive: true });
    }

    if (this.isAce()) {
      const renderer = this.editor.renderer;
      const session = this.editor.session;
      this.aceRenderer = renderer;
      this.aceSession = session;
      this.bindAce(renderer, 'afterRender', () => this.updateSlider());
      this.bindAce(renderer, 'themeChange', () => { this.clearColorCaches(); this.scheduleRender(); });
      this.bindAce(renderer, 'themeLoaded', () => { this.clearColorCaches(); this.scheduleRender(); });
      this.bindAce(renderer, 'resize', () => this.scheduleRender());
      this.bindAce(session, 'change', () => this.scheduleRender());
      this.bindAce(session, 'changeScrollTop', () => this.updateSlider());
      this.bindAce(this.editor, 'changeSession', () => this.handleAceSessionChange());
    }

    this.pollTimer = window.setInterval(() => {
      if (this.destroyed || !this.visible) return;
      this.ensureMounted();
      this.harvestVisibleDomLines();
      this.updateSlider();
    }, 500);
  }

  private bindAce(target: any, event: string, fn: (...args: any[]) => void): void {
    if (!target?.on) return;
    target.on(event, fn);
    this.aceHandlers.push({ target, event, fn });
  }

  private handleAceSessionChange(): void {
    const newSession = this.editor?.session;
    if (newSession && newSession !== this.aceSession) {
      this.aceHandlers = this.aceHandlers.filter((h) => {
        if (h.target === this.aceSession) { h.target?.off?.(h.event, h.fn); return false; }
        return true;
      });
      this.aceSession = newSession;
      this.bindAce(newSession, 'change', () => this.scheduleRender());
      this.bindAce(newSession, 'changeScrollTop', () => this.updateSlider());
    }
    this.clearColorCaches();
    this.scheduleRender();
  }

  private clearColorCaches(): void {
    this.tokenColorCache.clear();
    this.domLineColorCache.clear();
    this.cmTagColorCache.clear();
    this.knownTokenColors.clear();
    this.predictedTokenColors.clear();
    this.colorPalette = [];
    this.paletteBuilt = false;
    this.lastThemeKey = '';
  }

  private getLuminance(color: string): number {
    // Parse color and calculate relative luminance
    const rgb = this.parseColor(color);
    if (!rgb) return 0.5;
    const [r, g, b] = rgb.map(v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  private parseColor(color: string): [number, number, number] | null {
    // Handle rgb/rgba
    const rgbMatch = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (rgbMatch) return [parseInt(rgbMatch[1]), parseInt(rgbMatch[2]), parseInt(rgbMatch[3])];
    // Handle hex
    const hexMatch = color.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
    if (hexMatch) return [parseInt(hexMatch[1], 16), parseInt(hexMatch[2], 16), parseInt(hexMatch[3], 16)];
    // Handle named colors (basic)
    const namedColors: Record<string, [number, number, number]> = {
      'white': [255, 255, 255], 'black': [0, 0, 0], 'red': [255, 0, 0],
      'green': [0, 128, 0], 'blue': [0, 0, 255], 'yellow': [255, 255, 0],
      'cyan': [0, 255, 255], 'magenta': [255, 0, 255], 'gray': [128, 128, 128],
      'grey': [128, 128, 128], 'orange': [255, 165, 0], 'purple': [128, 0, 128],
      'pink': [255, 192, 203], 'brown': [165, 42, 42]
    };
    return namedColors[color.toLowerCase()] || null;
  }

  private buildColorPalette(): void {
    if (this.paletteBuilt) return;
    this.colorPalette = [];
    this.knownTokenColors.clear();

    // Collect known colors from tokenColorCache
    for (const [tokenType, color] of this.tokenColorCache) {
      const luminance = this.getLuminance(color);
      this.colorPalette.push({ tokenType, color, luminance });
      // Store base token type (first part before dot)
      const baseType = tokenType.split('.')[0];
      if (!this.knownTokenColors.has(baseType)) {
        this.knownTokenColors.set(baseType, color);
      }
    }

    // Also collect from cmTagColorCache
    for (const [tagName, color] of this.cmTagColorCache) {
      const luminance = this.getLuminance(color);
      this.colorPalette.push({ tokenType: tagName, color, luminance });
      if (!this.knownTokenColors.has(tagName)) {
        this.knownTokenColors.set(tagName, color);
      }
    }

    // Collect from domLineColorCache (sample some lines)
    let sampleCount = 0;
    for (const runs of this.domLineColorCache.values()) {
      for (const run of runs) {
        if (run.color && run.text.trim()) {
          const luminance = this.getLuminance(run.color);
          this.colorPalette.push({ tokenType: 'dom', color: run.color, luminance });
          if (!this.knownTokenColors.has('dom')) {
            this.knownTokenColors.set('dom', run.color);
          }
        }
      }
      if (++sampleCount > 50) break; // Sample first 50 lines
    }

    // Sort by luminance for better prediction
    this.colorPalette.sort((a, b) => a.luminance - b.luminance);
    this.paletteBuilt = true;
  }

  private findSimilarTokenType(unknownType: string): string | null {
    const lowerUnknown = unknownType.toLowerCase();
    
    // Direct mapping for common token types
    const typeMap: Record<string, string[]> = {
      'variable': ['variable', 'identifier', 'name', 'var', 'local', 'parameter'],
      'function': ['function', 'method', 'func', 'def', 'call'],
      'keyword': ['keyword', 'control', 'statement', 'modifier'],
      'string': ['string', 'template', 'char', 'character', 'quote'],
      'number': ['number', 'integer', 'float', 'decimal', 'numeric'],
      'comment': ['comment', 'doc', 'documentation'],
      'operator': ['operator', 'op', 'symbol', 'punctuation'],
      'type': ['type', 'class', 'interface', 'typename', 'classname'],
      'property': ['property', 'field', 'member', 'attribute', 'prop'],
      'constant': ['constant', 'const', 'enum', 'static'],
      'tag': ['tag', 'element', 'html', 'xml'],
      'attribute': ['attribute', 'attr'],
      'namespace': ['namespace', 'module', 'import', 'export'],
      'regexp': ['regexp', 'regex', 'pattern'],
      'meta': ['meta', 'annotation', 'decorator', 'preprocessor'],
      'invalid': ['invalid', 'error', 'illegal'],
      'heading': ['heading', 'header', 'title'],
      'link': ['link', 'url', 'uri'],
      'label': ['label', 'goto'],
      'literal': ['literal', 'value'],
      'boolean': ['bool', 'boolean', 'true', 'false'],
      'null': ['null', 'nil', 'none', 'undefined'],
      'operatorKeyword': ['operatorkeyword'],
      'self': ['self', 'this', 'super'],
      'definitionKeyword': ['definitionkeyword'],
      'moduleKeyword': ['modulekeyword'],
      'controlKeyword': ['controlkeyword'],
    };

    // Check if unknown type contains any known category
    for (const [category, keywords] of Object.entries(typeMap)) {
      for (const kw of keywords) {
        if (lowerUnknown.includes(kw)) {
          // Find a known token of this category
          for (const knownType of this.knownTokenColors.keys()) {
            const knownLower = knownType.toLowerCase();
            for (const kw2 of keywords) {
              if (knownLower.includes(kw2)) return knownType;
            }
          }
          return category;
        }
      }
    }

    // Fallback: find any known token with similar name
    for (const knownType of this.knownTokenColors.keys()) {
      const knownLower = knownType.toLowerCase();
      // Check for common substrings
      if (lowerUnknown.length > 3 && knownLower.length > 3) {
        if (knownLower.includes(lowerUnknown) || lowerUnknown.includes(knownLower)) {
          return knownType;
        }
      }
    }

    return null;
  }

  private predictUnknownTokenColors(): void {
    if (!this.smartThemeEnabled) return;
    this.buildColorPalette();
    if (this.colorPalette.length === 0) return;

    this.predictedTokenColors.clear();

    // Get all unique token types we've encountered (from cache keys)
    const allTokenTypes = new Set<string>();
    for (const key of this.tokenColorCache.keys()) {
      allTokenTypes.add(key);
    }
    for (const key of this.cmTagColorCache.keys()) {
      allTokenTypes.add(key);
    }

    // For each unknown token type, predict its color
    for (const tokenType of allTokenTypes) {
      if (this.tokenColorCache.has(tokenType) || this.cmTagColorCache.has(tokenType)) continue;
      if (this.predictedTokenColors.has(tokenType)) continue;

      // Try to find similar known token type
      const similarType = this.findSimilarTokenType(tokenType);
      if (similarType && this.knownTokenColors.has(similarType)) {
        this.predictedTokenColors.set(tokenType, this.knownTokenColors.get(similarType)!);
        continue;
      }

      // Fallback: predict based on luminance distribution
      // Use median luminance color from palette
      const medianIdx = Math.floor(this.colorPalette.length / 2);
      const predictedColor = this.colorPalette[medianIdx]?.color;
      if (predictedColor) {
        this.predictedTokenColors.set(tokenType, predictedColor);
      }
    }
  }

  private getPredictedColor(tokenType: string): string | null {
    if (!this.smartThemeEnabled) return null;
    return this.predictedTokenColors.get(tokenType) || null;
  }

  private ensureMounted(): void {
    const container = this.getContainer();
    if (!container) return;
    if (this.root.parentElement !== container) {
      const style = window.getComputedStyle(container);
      if (style.position === 'static') container.style.position = 'relative';
      container.appendChild(this.root);
      this.scheduleRender();
    }
  }

  public isConnectedToEditor(editor: AnyEditor): boolean {
    const container = this.getContainer();
    return this.editor === editor && !!this.root.isConnected && !!container && this.root.parentElement === container;
  }

  public scheduleRender(): void {
    if (this.destroyed || !this.visible) return;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private getTotalLines(): number {
    if (this.isCodeMirror()) return Math.max(1, Number(this.editor?.state?.doc?.lines || 1));
    if (this.isAce()) {
      const session = this.editor.session;
      return Math.max(1, Number(session?.getScreenLength?.() ?? session?.getLength?.() ?? 1));
    }
    return 1;
  }

  private getLineText(lineIndexZeroBased: number): string {
    try {
      if (this.isCodeMirror()) {
        const doc = this.editor.state.doc;
        const lineNo = Math.min(doc.lines, Math.max(1, lineIndexZeroBased + 1));
        return String(doc.line(lineNo)?.text ?? '');
      }
      if (this.isAce()) {
        return String(this.editor.session?.getLine?.(lineIndexZeroBased) ?? '');
      }
    } catch {}
    return '';
  }

  private getEditorTextColor(container: HTMLElement): string {
    const containerStyle = window.getComputedStyle(container);
    return containerStyle.color || 'rgba(255,255,255,0.85)';
  }

  private getEditorBackground(container: HTMLElement): string {
    const scrollEl = this.getScrollElement();
    const candidates = [this.editor?.contentDOM, scrollEl, this.editor?.renderer?.scroller, this.editor?.renderer?.content, container].filter(Boolean) as HTMLElement[];
    for (const el of candidates) {
      const bg = window.getComputedStyle(el).backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
    }
    return window.getComputedStyle(container).backgroundColor || 'rgba(0,0,0,0.2)';
  }

  private getThemeKey(container: HTMLElement): string {
    if (this.isCodeMirror()) {
      // class changes when theme changes in CM
      return `cm:${container.className}|${this.editor?.dom?.className || ''}|${document.body.className || ''}`;
    }
    if (this.isAce()) {
      const theme = this.editor?.renderer?.theme?.cssClass || this.editor?.getTheme?.() || '';
      return `ace:${theme}:${container.className}`;
    }
    return `other:${container.className}`;
  }

  private ensureThemeCache(container: HTMLElement): void {
    const key = this.getThemeKey(container);
    if (key === this.lastThemeKey) return;
    this.lastThemeKey = key;
    this.tokenColorCache.clear();
    this.domLineColorCache.clear();
  }

  private getCmLanguage(): any {
    if (this.cmLanguage) return this.cmLanguage;
    try {
      this.cmLanguage = acode.require('@codemirror/language');
    } catch {
      this.cmLanguage = null;
    }
    return this.cmLanguage;
  }

  private getCmLezerHighlight(): any {
    if (this.cmLezerHighlight) return this.cmLezerHighlight;
    try {
      this.cmLezerHighlight = acode.require('@lezer/highlight');
    } catch {
      this.cmLezerHighlight = null;
    }
    return this.cmLezerHighlight;
  }

  private harvestVisibleDomLines(): void {
    if (!this.isCodeMirror()) return;
    const view = this.editor;
    const contentDom = view?.contentDOM as HTMLElement | undefined;
    if (!view?.state?.doc || !contentDom) return;
    const docLen = Number(view.state.doc.length || 0);
    const totalLines = Number(view.state.doc.lines || 0);

    // On edits, line indexes can shift. Clear stale index-based cache.
    if ((this.lastDocLen !== -1 && docLen !== this.lastDocLen) || (this.lastDocLines !== -1 && totalLines !== this.lastDocLines)) {
      this.domLineColorCache.clear();
    }
    this.lastDocLen = docLen;
    this.lastDocLines = totalLines;

    const lineEls = Array.from(contentDom.querySelectorAll('.cm-line')) as HTMLElement[];
    if (!lineEls.length) return;

    for (const lineEl of lineEls) {
      try {
        let lineNo = -1;
        if (typeof view.posAtDOM === 'function') {
          const pos = view.posAtDOM(lineEl, 0);
          if (typeof pos === 'number' && pos >= 0) {
            lineNo = view.state.doc.lineAt(Math.min(pos, view.state.doc.length)).number;
          }
        }
        if (lineNo < 1 || lineNo > totalLines) continue;
        const runs = this.extractDomRuns(lineEl);
        if (runs.length) this.domLineColorCache.set(lineNo - 1, runs);
      } catch {
        // ignore a single line failure
      }
    }

    if (this.domLineColorCache.size > 4000) {
      const keys = Array.from(this.domLineColorCache.keys());
      for (let i = 0; i < keys.length - 2500; i++) this.domLineColorCache.delete(keys[i]);
    }
  }

  private extractDomRuns(lineEl: HTMLElement): Array<{ text: string; color: string }> {
    const runs: Array<{ text: string; color: string }> = [];
    const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent || '';
      if (!text) continue;
      const parent = (node.parentElement || lineEl) as HTMLElement;
      const style = window.getComputedStyle(parent);
      const color = style.color || '';
      const deco = (style.textDecorationLine || (style as any).textDecoration || '').toString();
      // Skip CM widget/injected artifacts if any weird zero-width text appears
      runs.push({ text, color });
      if (deco && deco !== 'none') {
        // no-op; we only care about color for minimap
      }
    }
    if (!runs.length) {
      runs.push({ text: lineEl.textContent || '', color: window.getComputedStyle(lineEl).color || '' });
    }
    return runs;
  }

  private getTokenClassForNodeName(name: string): string | null {
    const n = name || '';
    // Heuristic mapping for common CM/Lezer node names
    if (/Comment/.test(n)) return 'tok-comment';
    if (/String|Template|Character|Char|Quote/.test(n)) return 'tok-string';
    if (/RegExp/.test(n)) return 'tok-regexp';
    if (/Number|Integer|Float|Decimal/.test(n)) return 'tok-number';
    if (/Bool|Boolean|Null|Atom|Nil/.test(n)) return 'tok-atom';
    if (/Keyword|Modifier|Control|Self|Import|Export/.test(n)) return 'tok-keyword';
    if (/Operator|Compare|Arith|Logic|Equals|Arrow/.test(n)) return 'tok-operator';
    if (/Punctuation|Separator|Delimiter|Brace|Paren|Bracket|Square|Comma|Semicolon|Colon/.test(n)) return 'tok-punctuation';
    if (/TypeName|Type/.test(n)) return 'tok-typeName';
    if (/ClassName/.test(n)) return 'tok-className';
    if (/PropertyName|Property/.test(n)) return 'tok-propertyName';
    if (/AttributeName|Attribute/.test(n)) return 'tok-attributeName';
    if (/TagName|Tag/.test(n)) return 'tok-tagName';
    if (/Function|Method/.test(n)) return 'tok-variableName tok-function tok-definition';
    if (/VariableName|Variable|Identifier|Name/.test(n)) return 'tok-variableName';
    if (/Meta|Annotation|Processing/.test(n)) return 'tok-meta';
    if (/Heading/.test(n)) return 'tok-heading';
    if (/Link|URL/.test(n)) return 'tok-link';
    if (/LabelName/.test(n)) return 'tok-labelName';
    if (/Namespace/.test(n)) return 'tok-namespace';
    if (/Literal/.test(n)) return 'tok-literal';
    if (/Invalid/.test(n)) return 'tok-invalid';
    return null;
  }

  private resolveTokenColorByClass(tokenClass: string | null, container: HTMLElement): string | null {
    if (!tokenClass) return null;
    const key = `cmcls:${tokenClass}`;
    if (this.tokenColorCache.has(key)) return this.tokenColorCache.get(key) || null;

    // Probe inside editor DOM so theme selectors apply.
    const probeHost = this.editor?.contentDOM || this.editor?.dom || container;
    const probe = document.createElement('span');
    probe.className = tokenClass;
    probe.textContent = 'x';
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.pointerEvents = 'none';
    probeHost.appendChild(probe);
    const color = window.getComputedStyle(probe).color || '';
    probe.remove();

    if (color) {
      this.tokenColorCache.set(key, color);
      // Update known colors for smart prediction
      if (this.smartThemeEnabled) {
        const baseType = tokenClass.split(' ')[0].replace('tok-', '');
        if (!this.knownTokenColors.has(baseType)) {
          this.knownTokenColors.set(baseType, color);
          this.paletteBuilt = false; // Rebuild palette with new color
        }
      }
    }
    return color || null;
  }

  private getTagByNodeName(name: string): any | null {
    const lezer = this.getCmLezerHighlight();
    const t = lezer?.tags;
    if (!t || !name) return null;
    const n = name;
    // Common Lezer node names -> tags
    if (/LineComment|BlockComment|Comment/.test(n)) return t.comment;
    if (/String|TemplateString|QuotedLiteral/.test(n)) return t.string;
    if (/Character/.test(n)) return t.character;
    if (/Escape/.test(n)) return t.escape;
    if (/RegExp/.test(n)) return t.regexp;
    if (/Number|Integer|Float|Decimal/.test(n)) return t.number;
    if (/Bool|Boolean/.test(n)) return t.bool;
    if (/Null|Nil/.test(n)) return t.null;
    if (/Atom/.test(n)) return t.atom;
    if (/Keyword|ControlKeyword|DefinitionKeyword|ModuleKeyword/.test(n)) return t.keyword;
    if (/OperatorKeyword/.test(n)) return t.operatorKeyword;
    if (/Self/.test(n)) return t.self;
    if (/TypeName/.test(n)) return t.typeName;
    if (/ClassName/.test(n)) return t.className;
    if (/TagName/.test(n)) return t.tagName;
    if (/AttributeName/.test(n)) return t.attributeName;
    if (/PropertyName/.test(n)) return t.propertyName;
    if (/LabelName/.test(n)) return t.labelName;
    if (/Namespace/.test(n)) return t.namespace;
    if (/MacroName/.test(n)) return t.macroName;
    if (/Function|MethodName/.test(n)) return t.function?.(t.variableName) || t.variableName;
    if (/VariableName|Identifier/.test(n)) return t.variableName;
    if (/Operator|CompareOp|ArithOp|LogicOp|Equals/.test(n)) return t.operator;
    if (/Punctuation|Separator|Delimiter/.test(n)) return t.punctuation;
    if (/Brace|Paren|Bracket|SquareBracket/.test(n)) return t.bracket;
    if (/AngleBracket/.test(n)) return t.angleBracket;
    if (/Meta|Annotation/.test(n)) return t.meta;
    if (/Heading/.test(n)) return t.heading;
    if (/Link|URL/.test(n)) return t.link;
    if (/Invalid/.test(n)) return t.invalid;
    return null;
  }

  private resolveTokenColorForNode(node: any, container: HTMLElement): string | null {
    const lang = this.getCmLanguage();
    const lezer = this.getCmLezerHighlight();
    const state = this.editor?.state;
    const nodeType = node?.type;
    const name = nodeType?.name || node?.name || '';

    // 1) Try class from highlightingFor(state, [tag]) (works with classHighlighter themes)
    try {
      const tag = this.getTagByNodeName(name);
      if (lang?.highlightingFor && state && tag) {
        const cls = lang.highlightingFor(state, [tag]);
        if (typeof cls === 'string' && cls.trim()) {
          const color = this.resolveTokenColorByClass(cls, container);
          if (color) return color;
        }
      }
    } catch {}

    // 2) Try styleTags/prop rule-derived approach via node name->tok class heuristic
    const cls = this.getTokenClassForNodeName(name);
    const byClass = this.resolveTokenColorByClass(cls, container);
    if (byClass) return byClass;

    // 3) Try direct tag-to-class guess for common tags
    try {
      const t = lezer?.tags;
      if (t) {
        const tag = this.getTagByNodeName(name);
        if (tag) {
          // common classHighlighter naming
          const guessMap: Array<[any, string]> = [
            [t.comment, 'tok-comment'],
            [t.string, 'tok-string'],
            [t.number, 'tok-number'],
            [t.keyword, 'tok-keyword'],
            [t.operator, 'tok-operator'],
            [t.punctuation, 'tok-punctuation'],
            [t.variableName, 'tok-variableName'],
            [t.propertyName, 'tok-propertyName'],
            [t.typeName, 'tok-typeName'],
            [t.className, 'tok-className'],
            [t.tagName, 'tok-tagName'],
            [t.attributeName, 'tok-attributeName'],
            [t.bool, 'tok-bool'],
            [t.atom, 'tok-atom'],
            [t.meta, 'tok-meta'],
          ];
          for (const [tg, gcls] of guessMap) {
            if (tg === tag) {
              const c = this.resolveTokenColorByClass(gcls, container);
              if (c) return c;
            }
          }
        }
      }
    } catch {}

    // 4) Smart theme detection: predict color based on known token colors
    if (this.smartThemeEnabled) {
      // Try to predict using node name
      const predicted = this.getPredictedColor(name);
      if (predicted) return predicted;
      // Try base token class
      const baseClass = this.getTokenClassForNodeName(name);
      if (baseClass) {
        const baseType = baseClass.replace('tok-', '');
        const predicted2 = this.getPredictedColor(baseType);
        if (predicted2) return predicted2;
      }
    }

    return null;
  }

  private getCodeMirrorSyntaxRuns(lineIndexZeroBased: number): Array<{ text: string; color: string }> | null {
    if (!this.isCodeMirror()) return null;
    const lang = this.getCmLanguage();
    const view = this.editor;
    const state = view?.state;
    if (!lang || !state?.doc) return null;

    const lineNo = lineIndexZeroBased + 1;
    if (lineNo < 1 || lineNo > state.doc.lines) return null;
    const line = state.doc.line(lineNo);
    const lineText = String(line.text ?? '');
    if (!lineText) return [{ text: '', color: this.getEditorTextColor(this.getContainer() || document.body) }];

    try {
      const syntaxTree = lang.syntaxTree;
      const ensureSyntaxTree = lang.ensureSyntaxTree;
      let tree: any = null;
      // Prefer already-parsed tree (fast). Avoid forcing parse for far-off lines.
      if (typeof syntaxTree === 'function') {
        try { tree = syntaxTree(state); } catch {}
      }
      // Only ask ensureSyntaxTree for nearby/small ranges to improve coverage progressively.
      if (!tree && typeof ensureSyntaxTree === 'function') {
        try { tree = ensureSyntaxTree(state, Math.min(state.doc.length, line.to + 64), 25); } catch {}
      }
      if (!tree) return null;

      const defaultColor = this.getEditorTextColor(this.getContainer() || document.body);
      const segments: Array<{ from: number; to: number; color: string; depth: number }> = [];
      let depth = 0;

      tree.iterate({
        from: line.from,
        to: line.to,
        enter: (node: any) => {
          depth++;
          const nodeType = node?.type || node?.node?.type;
          const name = nodeType?.name || node?.name || '';
          if (!name || name === 'Document' || name === 'Script' || name === 'Program') return;
          const color = this.resolveTokenColorForNode(nodeType ? { type: nodeType, name } : node, this.getContainer() || document.body);
          if (!color) return;
          const from = Math.max(line.from, node.from);
          const to = Math.min(line.to, node.to);
          if (to > from) segments.push({ from, to, color, depth });
        },
        leave: () => { depth = Math.max(0, depth - 1); }
      });

      if (!segments.length) return null;
      // narrower/deeper segments override broader ones
      segments.sort((a, b) => (a.from - b.from) || (a.depth - b.depth) || ((a.to - a.from) - (b.to - b.from)));

      // Build simple run list by scanning segments in order (good enough for minimap)
      const runs: Array<{ text: string; color: string }> = [];
      let cursor = line.from;
      let lastColor = defaultColor;
      for (const seg of segments) {
        if (seg.to <= cursor) continue;
        const start = Math.max(cursor, seg.from);
        if (start > cursor) {
          runs.push({ text: lineText.slice(cursor - line.from, start - line.from), color: lastColor || defaultColor });
        }
        const end = Math.max(start, seg.to);
        runs.push({ text: lineText.slice(start - line.from, end - line.from), color: seg.color || defaultColor });
        cursor = end;
        lastColor = seg.color || defaultColor;
        if (cursor >= line.to) break;
      }
      if (cursor < line.to) {
        runs.push({ text: lineText.slice(cursor - line.from), color: defaultColor });
      }
      return runs.filter(r => r.text.length > 0);
    } catch {
      return null;
    }
  }

  private getAceTokens(lineIndexZeroBased: number): Array<{ value: string; type?: string }> | null {
    if (!this.isAce()) return null;
    try {
      const session = this.editor.session;
      let tokens = typeof session?.getTokens === 'function' ? session.getTokens(lineIndexZeroBased) : null;
      if ((!tokens || !tokens.length) && session?.bgTokenizer?.getTokens) {
        tokens = session.bgTokenizer.getTokens(lineIndexZeroBased);
      }
      if (Array.isArray(tokens) && tokens.length) return tokens;
    } catch {}
    return null;
  }

  private resolveAceTokenColor(tokenType: string | undefined, fallback: string, container: HTMLElement): string {
    if (!tokenType) return fallback;
    const cached = this.tokenColorCache.get(tokenType);
    if (cached) return cached;

    const parts = tokenType.split('.').filter(Boolean);
    const candidates: string[] = [];
    for (let i = parts.length; i > 0; i--) candidates.push(parts.slice(0, i).join('.'));
    if (parts[0]) candidates.push(parts[0]);

    const probe = document.createElement('span');
    probe.style.display = 'none';
    probe.style.position = 'absolute';
    container.appendChild(probe);

    let color = fallback;
    for (const type of candidates) {
      const cls = type.split('.').map(p => `ace_${p}`).join(' ');
      const simple = `ace_${type.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      probe.className = cls || simple;
      let c = window.getComputedStyle(probe).color;
      if (!c) {
        probe.className = simple;
        c = window.getComputedStyle(probe).color;
      }
      if (c) { color = c; break; }
    }
    probe.remove();
    this.tokenColorCache.set(tokenType, color);

    // Update known colors for smart prediction
    if (this.smartThemeEnabled && color !== fallback) {
      const baseType = tokenType.split('.')[0];
      if (!this.knownTokenColors.has(baseType)) {
        this.knownTokenColors.set(baseType, color);
        this.paletteBuilt = false;
      }
    }
    return color;
  }

  private getMetrics() {
    const container = this.getContainer();
    const scrollEl = this.getScrollElement();
    const totalLines = this.getTotalLines();

    let viewportHeight = 0;
    let scrollTop = 0;
    let contentHeight = 0;
    let lineHeight = 14;

    if (this.isAce()) {
      const renderer = this.editor.renderer;
      lineHeight = Math.max(1, Number(renderer?.lineHeight) || 14);
      viewportHeight = Math.max(1, Number(renderer?.$size?.scrollerHeight) || (scrollEl?.clientHeight ?? 0) || (container?.clientHeight ?? 0) || 1);
      scrollTop = Math.max(0, Number(renderer?.getScrollTop?.() ?? scrollEl?.scrollTop ?? 0));
      const maxH = Number(renderer?.layerConfig?.maxHeight);
      contentHeight = Math.max(lineHeight, (Number.isFinite(maxH) && maxH > 0 ? maxH : totalLines * lineHeight));
    } else if (this.isCodeMirror()) {
      viewportHeight = Math.max(1, Number(scrollEl?.clientHeight) || (container?.clientHeight ?? 0) || 1);
      scrollTop = Math.max(0, Number(scrollEl?.scrollTop) || 0);
      contentHeight = Math.max(viewportHeight, Number(scrollEl?.scrollHeight) || viewportHeight);
      lineHeight = Math.max(10, contentHeight / Math.max(1, totalLines));
    } else {
      viewportHeight = Math.max(1, Number(scrollEl?.clientHeight) || (container?.clientHeight ?? 0) || 1);
      scrollTop = Math.max(0, Number(scrollEl?.scrollTop) || 0);
      contentHeight = Math.max(viewportHeight, Number(scrollEl?.scrollHeight) || viewportHeight);
    }

    const sizeScale = Math.max(0.5, Math.min(2, this.sizePercent / 100));
    const width = Math.round((this.renderMode === 'text' ? 132 : 108) * sizeScale);
    const maxHeight = Math.max(70, Math.min(viewportHeight - 12, Math.round(560 * sizeScale)));
    const minHeight = Math.max(56, Math.round(72 * sizeScale));
    const paddingY = 4;

    // Dynamic content-based height to avoid wasted panel space.
    const targetRowHeight = (this.renderMode === 'text' ? 3 : 2) * sizeScale;
    const naturalRows = Math.max(20, Math.min(totalLines, 220));
    const contentDrawHeight = paddingY * 2 + naturalRows * targetRowHeight;
    const drawHeight = Math.max(minHeight, Math.min(maxHeight, contentDrawHeight));

    return { totalLines, viewportHeight, scrollTop, contentHeight, lineHeight, width, drawHeight };
  }

  private applySmartColorsToLine(line: string, defaultColor: string): Array<{ text: string; color: string }> {
    const runs: Array<{ text: string; color: string }> = [];
    
    // Common patterns with their token type categories
    const patterns: Array<{ regex: RegExp; tokenType: string }> = [
      { regex: /\/\/.*$/, tokenType: 'comment' },
      { regex: /\/\*[\s\S]*?\*\//, tokenType: 'comment' },
      { regex: /"(?:[^"\\]|\\.)*"/g, tokenType: 'string' },
      { regex: /'(?:[^'\\]|\\.)*'/g, tokenType: 'string' },
      { regex: /`(?:[^`\\]|\\.)*`/g, tokenType: 'string' },
      { regex: /\b\d+\.?\d*\b/g, tokenType: 'number' },
      { regex: /\b(true|false|null|undefined|None|nil)\b/g, tokenType: 'boolean' },
      { regex: /\b(function|def|fn|func|method)\b/g, tokenType: 'function' },
      { regex: /\b(class|interface|type|struct|enum)\b/g, tokenType: 'type' },
      { regex: /\b(if|else|for|while|switch|case|break|continue|return|try|catch|finally|throw)\b/g, tokenType: 'keyword' },
      { regex: /\b(var|let|const|val|var|final)\b/g, tokenType: 'keyword' },
      { regex: /\b(this|self|super)\b/g, tokenType: 'self' },
      { regex: /\b(import|export|from|require|include|use)\b/g, tokenType: 'namespace' },
      { regex: /\b(public|private|protected|static|async|await|override|abstract)\b/g, tokenType: 'modifier' },
      { regex: /[+\-*/%=<>!&|^~?:]+/g, tokenType: 'operator' },
      { regex: /[{}[\](),;.]+/g, tokenType: 'punctuation' },
      { regex: /\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g, tokenType: 'variable' },
    ];

    // Sort matches by position
    const matches: Array<{ start: number; end: number; tokenType: string; text: string }> = [];
    
    for (const { regex, tokenType } of patterns) {
      let match;
      while ((match = regex.exec(line)) !== null) {
        matches.push({
          start: match.index,
          end: match.index + match[0].length,
          tokenType,
          text: match[0]
        });
        if (!regex.global) break;
      }
    }

    // Sort by start position, then by length (longer first for overlapping)
    matches.sort((a, b) => a.start - b.start || b.end - a.end - (a.end - a.start));

    // Merge overlapping matches, preferring more specific token types
    const merged: Array<{ start: number; end: number; tokenType: string; text: string }> = [];
    for (const match of matches) {
      let overlaps = false;
      for (const existing of merged) {
        if (match.start < existing.end && match.end > existing.start) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        merged.push(match);
      }
    }

    // Sort merged by position
    merged.sort((a, b) => a.start - b.start);

    // Build runs
    let lastEnd = 0;
    for (const match of merged) {
      if (match.start > lastEnd) {
        runs.push({ text: line.slice(lastEnd, match.start), color: defaultColor });
      }
      const predictedColor = this.getPredictedColor(match.tokenType);
      runs.push({ text: match.text, color: predictedColor || defaultColor });
      lastEnd = match.end;
    }
    if (lastEnd < line.length) {
      runs.push({ text: line.slice(lastEnd), color: defaultColor });
    }

    return runs.length > 0 ? runs : [{ text: line, color: defaultColor }];
  }

  private render(): void {
    if (this.destroyed || !this.visible) return;
    const container = this.getContainer();
    if (!container || !container.isConnected) {
      this.root.classList.add('acode-minimap--hidden');
      return;
    }

    this.ensureMounted();
    this.ensureThemeCache(container);
    // Harvest visible rendered lines (exact theme colors). Keep cache persistent so
    // colors remain for previously seen lines; syntax-tree fallback colors the rest.
    this.harvestVisibleDomLines();

    const metrics = this.getMetrics();
    if (metrics.totalLines <= 1 || metrics.viewportHeight < 60) {
      this.root.classList.add('acode-minimap--hidden');
      return;
    }

    this.root.classList.remove('acode-minimap--hidden');

    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const cssWidth = metrics.width;
    const cssHeight = Math.floor(metrics.drawHeight);
    const pixelW = Math.floor(cssWidth * dpr);
    const pixelH = Math.floor(cssHeight * dpr);
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.root.style.width = `${cssWidth}px`;
    this.root.style.height = `${cssHeight}px`;

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const bg = this.getEditorBackground(container);
    ctx.fillStyle = bg;
    ctx.globalAlpha = 0.22;
    ctx.fillRect(0, 0, cssWidth, cssHeight);
    ctx.globalAlpha = 1;

    const defaultColor = this.getEditorTextColor(container);
    const lineCount = metrics.totalLines;
    const paddingX = 4;
    const paddingY = 3;
    const usableH = Math.max(10, cssHeight - paddingY * 2);

    // Fit rows to actual minimap height (no wasted empty panel).
    let rowHeight = Math.max(1, usableH / Math.max(1, lineCount));
    if (this.renderMode === 'text') rowHeight = Math.max(2.4, Math.min(4.5, rowHeight));
    else rowHeight = Math.max(1, Math.min(2.4, rowHeight));

    const totalRenderable = Math.max(1, Math.min(lineCount, Math.floor(usableH / Math.max(1, rowHeight))));
    const step = lineCount > totalRenderable ? lineCount / totalRenderable : 1;

    const fontSize = this.renderMode === 'text'
      ? Math.max(2.2, Math.min(3.6, rowHeight * 0.95))
      : Math.max(1, rowHeight);
    if (this.renderMode === 'text') {
      ctx.font = `${fontSize}px monospace`;
      ctx.textBaseline = 'top';
    }
    const charWidth = this.renderMode === 'text'
      ? Math.max(1.2, ctx.measureText('M').width || fontSize * 0.6)
      : Math.max(0.5, rowHeight * 0.55);
    const maxChars = Math.max(8, Math.floor((cssWidth - paddingX * 2) / charWidth));

    for (let i = 0; i < totalRenderable; i++) {
      const lineIndex = Math.min(lineCount - 1, Math.floor(i * step));
      const y = paddingY + i * rowHeight;
      if (y > cssHeight - 1) break;

      // 1) Exact colors from rendered DOM lines (best / identical for visible+cached lines)
      const domRuns = this.domLineColorCache.get(lineIndex);
      if (domRuns && domRuns.length) {
        this.drawRuns(ctx, domRuns, paddingX, y, rowHeight, charWidth, maxChars, cssWidth, defaultColor);
        continue;
      }

      // 2) Syntax-tree based colors (good for CM, whole file)
      const cmRuns = this.getCodeMirrorSyntaxRuns(lineIndex);
      if (cmRuns && cmRuns.length) {
        this.drawRuns(ctx, cmRuns, paddingX, y, rowHeight, charWidth, maxChars, cssWidth, defaultColor);
        continue;
      }

      // 3) Ace tokens (fallback only)
      const aceTokens = this.getAceTokens(lineIndex);
      if (aceTokens && aceTokens.length) {
        let x = paddingX;
        for (const token of aceTokens) {
          const text = String(token?.value ?? '').replace(/\t/g, '  ');
          if (!text) continue;
          if (x > cssWidth - paddingX) break;
          const remainingChars = Math.floor((cssWidth - paddingX - x) / charWidth);
          if (remainingChars <= 0) break;
          const chunk = text.slice(0, remainingChars);
          if (/\S/.test(chunk)) {
            ctx.fillStyle = this.resolveAceTokenColor(token?.type, defaultColor, container);
            ctx.globalAlpha = 0.9;
            this.drawTextBlocks(ctx, chunk, x, y, charWidth, rowHeight, fontSize);
          }
          x += chunk.length * charWidth;
        }
        continue;
      }

      // 4) Plain fallback with smart theme detection
      const line = this.getLineText(lineIndex);
      if (!line) continue;
      const processedLine = line.replace(/\t/g, '  ').slice(0, maxChars);
      
      if (this.smartThemeEnabled && this.colorPalette.length > 0) {
        // Try to apply predicted colors to common patterns in the line
        const runs = this.applySmartColorsToLine(processedLine, defaultColor);
        this.drawRuns(ctx, runs, paddingX, y, rowHeight, charWidth, maxChars, cssWidth, defaultColor);
      } else {
        const chunk = processedLine;
        ctx.fillStyle = defaultColor;
        ctx.globalAlpha = 0.55;
        this.drawTextBlocks(ctx, chunk, paddingX, y, charWidth, rowHeight, fontSize);
      }
    }

    ctx.restore();
    this.updateSlider(metrics);
  }

  private drawRuns(
    ctx: CanvasRenderingContext2D,
    runs: Array<{ text: string; color: string }>,
    paddingX: number,
    y: number,
    rowHeight: number,
    charWidth: number,
    maxChars: number,
    cssWidth: number,
    defaultColor: string
  ): void {
    let x = paddingX;
    let remaining = maxChars;
    const fontSize = this.renderMode === 'text' ? Math.max(2.2, Math.min(3.6, rowHeight * 0.95)) : rowHeight;
    for (const run of runs) {
      if (remaining <= 0 || x > cssWidth - paddingX) break;
      const text = String(run.text ?? '').replace(/\t/g, '  ');
      if (!text) continue;
      const chunk = text.slice(0, remaining);
      remaining -= chunk.length;
      if (/\S/.test(chunk)) {
        ctx.fillStyle = run.color || defaultColor;
        ctx.globalAlpha = 0.92;
        this.drawTextBlocks(ctx, chunk, x, y, charWidth, rowHeight, fontSize);
      }
      x += chunk.length * charWidth;
    }
  }

  private drawTextBlocks(ctx: CanvasRenderingContext2D, chunk: string, x: number, y: number, charWidth: number, rowHeight: number, fontSize: number): void {
    if (this.renderMode === 'text') {
      // Draw actual tiny characters (readable as minimap text, not full-size text)
      ctx.fillText(chunk, x, y);
      return;
    }

    let segStart: number | null = null;
    for (let c = 0; c < chunk.length; c++) {
      const isSpace = chunk[c] === ' ';
      if (!isSpace && segStart === null) segStart = c;
      if (isSpace && segStart !== null) {
        const w = (c - segStart) * charWidth;
        ctx.fillRect(x + segStart * charWidth, y, Math.max(0.8, w), Math.max(0.8, rowHeight - 0.2));
        segStart = null;
      }
    }
    if (segStart !== null) {
      const w = (chunk.length - segStart) * charWidth;
      ctx.fillRect(x + segStart * charWidth, y, Math.max(0.8, w), Math.max(0.8, rowHeight - 0.2));
    }
  }

  private updateSlider(metricsArg?: ReturnType<MiniMap['getMetrics']>): void {
    if (this.destroyed || this.root.classList.contains('acode-minimap--hidden')) return;
    const metrics = metricsArg ?? this.getMetrics();
    this.updateSliderFast(metrics.scrollTop, metrics.viewportHeight, metrics.contentHeight, metrics.drawHeight);
  }

  private getScrollTopNow(): number {
    if (this.isAce()) {
      const renderer = this.editor?.renderer;
      return Math.max(0, Number(renderer?.getScrollTop?.() ?? this.getScrollElement()?.scrollTop ?? 0));
    }
    return Math.max(0, Number(this.getScrollElement()?.scrollTop ?? 0));
  }

  private scrollFromPointer(clientY: number, useCachedMetrics = false): void {
    const rect = this.root.getBoundingClientRect();
    if (!rect.height) return;

    let viewportHeight = 0;
    let contentHeight = 0;
    let drawHeight = rect.height;

    if (useCachedMetrics && this.dragMetrics) {
      ({ viewportHeight, contentHeight, drawHeight } = this.dragMetrics);
    } else {
      const metrics = this.getMetrics();
      viewportHeight = metrics.viewportHeight;
      contentHeight = metrics.contentHeight;
      drawHeight = metrics.drawHeight;
      this.dragMetrics = { viewportHeight, contentHeight, drawHeight };
    }

    const y = Math.min(drawHeight, Math.max(0, clientY - rect.top));
    const ratio = y / Math.max(1, drawHeight);
    const targetCenter = ratio * contentHeight;
    const targetScrollTop = targetCenter - viewportHeight / 2;
    const maxScroll = Math.max(0, contentHeight - viewportHeight);
    const clamped = Math.min(maxScroll, Math.max(0, targetScrollTop));

    this.pendingScrollTop = clamped;
    this.queueScrollApply();
    this.updateSliderFast(clamped, viewportHeight, contentHeight, drawHeight);
  }

  private queueScrollApply(): void {
    if (this.scrollApplyRaf) return;
    this.scrollApplyRaf = requestAnimationFrame(() => {
      this.scrollApplyRaf = 0;
      if (this.pendingScrollTop == null) return;
      const top = this.pendingScrollTop;
      this.pendingScrollTop = null;
      this.setScrollTop(top);
    });
  }

  private updateSliderFast(scrollTop: number, viewportHeight: number, contentHeight: number, drawHeight: number): void {
    if (this.destroyed || this.root.classList.contains('acode-minimap--hidden')) return;
    const sliderHeight = Math.max(20, Math.min(drawHeight, (viewportHeight / Math.max(contentHeight, 1)) * drawHeight));
    const maxSliderTop = Math.max(0, drawHeight - sliderHeight);
    const maxScroll = Math.max(1, contentHeight - viewportHeight);
    const sliderTop = Math.min(maxSliderTop, Math.max(0, (scrollTop / maxScroll) * maxSliderTop));
    this.slider.style.height = `${sliderHeight}px`;
    this.slider.style.transform = `translateY(${sliderTop}px)`;
  }

  private setScrollTop(scrollTop: number): void {
    if (this.isAce()) {
      const renderer = this.editor?.renderer;
      if (typeof renderer?.scrollToY === 'function') { renderer.scrollToY(scrollTop); return; }
      if (typeof this.editor?.session?.setScrollTop === 'function') { this.editor.session.setScrollTop(scrollTop); return; }
    }

    if (this.isCodeMirror()) {
      const scrollEl = this.editor?.scrollDOM;
      if (scrollEl) { scrollEl.scrollTop = scrollTop; return; }
    }

    const scrollEl = this.getScrollElement();
    if (scrollEl) scrollEl.scrollTop = scrollTop;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.dragging = true;
    this.activePointerId = e.pointerId;
    this.lastPointerClientY = e.clientY;
    this.root.classList.add('acode-minimap--dragging');
    try { this.root.setPointerCapture?.(e.pointerId); } catch {}
    // Cache metrics once for smooth drag
    const m = this.getMetrics();
    this.dragMetrics = { viewportHeight: m.viewportHeight, contentHeight: m.contentHeight, drawHeight: m.drawHeight };
    this.scrollFromPointer(e.clientY, true);
    e.preventDefault();
    e.stopPropagation();
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.dragging) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    this.lastPointerClientY = e.clientY;
    this.scrollFromPointer(e.clientY, true);
    e.preventDefault();
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    if (!this.dragging) return;
    this.dragging = false;
    this.activePointerId = null;
    this.lastPointerClientY = null;
    this.dragMetrics = null;
    this.root.classList.remove('acode-minimap--dragging');
    // One refresh after drag ends to re-render sampled content for new position.
    this.scheduleRender();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.scrollApplyRaf) cancelAnimationFrame(this.scrollApplyRaf);
    this.scrollApplyRaf = 0;
    if (this.pollTimer !== null) { window.clearInterval(this.pollTimer); this.pollTimer = null; }

    this.root.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('resize', this.onWindowResize);

    if (this.scrollTarget && this.onScroll) this.scrollTarget.removeEventListener('scroll', this.onScroll);
    this.scrollTarget = null;
    this.onScroll = null;

    for (const h of this.aceHandlers) { try { h.target?.off?.(h.event, h.fn); } catch {} }
    this.aceHandlers = [];

    if (this.resizeObserver) { this.resizeObserver.disconnect(); this.resizeObserver = null; }
    this.root.remove();
  }
}
class MiniMapPlugin {
  public baseUrl = '';
  private styleEl: HTMLStyleElement | null = null;
  private minimap: MiniMap | null = null;
  private onSwitchFile: (() => void) | null = null;
  private retryTimer: number | null = null;
  private retryCount = 0;
  private mutationObserver: MutationObserver | null = null;
  private initInterval: number | null = null;
  private sideButton: any = null;
  private sideButtonTimer: number | null = null;
  private sideButtonRetries = 0;
  private minimapVisible = true;
  private settings: MiniMapSettings = { ...DEFAULT_SETTINGS };

  constructor() {
    // Do not call acode.require here; Acode may not be ready yet.
  }

  public async init(_$page: any, _cacheFile: any, _cacheFileUrl: string): Promise<void> {
    this.injectStyles();
    this.loadSettings();
    this.minimapVisible = false;
    this.setupSideButton();
    this.startWhenEditorReady();
    console.log('[MiniMap] init scheduled');
  }

  private startWhenEditorReady(): void {
    if (this.initInterval !== null) {
      window.clearInterval(this.initInterval);
      this.initInterval = null;
    }

    const trySetup = () => {
      const editor = this.getActiveEditor();
      if (!editor) return false;
      this.attachToEditor(true);
      this.bindEditorManager();
      this.observeDom();
      console.log('[MiniMap] editor detected, minimap setup attempted');
      return true;
    };

    if (trySetup()) return;

    this.initInterval = window.setInterval(() => {
      if (trySetup()) {
        if (this.initInterval !== null) {
          window.clearInterval(this.initInterval);
          this.initInterval = null;
        }
      }
    }, 300);
  }

  private normalizeOffset(v: unknown, fallback: number): number {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(200, Math.round(n)));
  }

  private normalizeSize(v: unknown, fallback: number): number {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(50, Math.min(200, Math.round(n)));
  }

  private loadSettings(): void {
    try {
      const settingsApi = acode.require('settings');
      const pluginSettings = settingsApi?.value?.[plugin.id];
      const pos = pluginSettings?.position;
      const mode = pluginSettings?.renderMode;
      if (pos === 'top-right' || pos === 'bottom-right' || pos === 'top-left' || pos === 'bottom-left') this.settings.position = pos;
      if (mode === 'blocks' || mode === 'text') this.settings.renderMode = mode;
      if (pluginSettings && ('offsetX' in pluginSettings)) this.settings.offsetX = this.normalizeOffset(pluginSettings.offsetX, this.settings.offsetX);
      if (pluginSettings && ('offsetY' in pluginSettings)) this.settings.offsetY = this.normalizeOffset(pluginSettings.offsetY, this.settings.offsetY);
      if (pluginSettings && ('size' in pluginSettings)) this.settings.size = this.normalizeSize(pluginSettings.size, this.settings.size);
      if (pluginSettings?.visibilityMode === 'always' || pluginSettings?.visibilityMode === 'button') {
        this.settings.visibilityMode = pluginSettings.visibilityMode;
      }
      if (pluginSettings?.smartThemeDetection !== undefined) {
        this.settings.smartThemeDetection = pluginSettings.smartThemeDetection === true || pluginSettings.smartThemeDetection === 'true';
      }
    } catch {
      // fallback
      try {
        const appSettings = (globalThis as any).appSettings;
        const value = appSettings?.value ?? appSettings;
        const saved = value?.[plugin.id];
        if (saved?.position === 'top-right' || saved?.position === 'bottom-right' || saved?.position === 'top-left' || saved?.position === 'bottom-left') this.settings.position = saved.position;
        if (saved?.renderMode === 'blocks' || saved?.renderMode === 'text') this.settings.renderMode = saved.renderMode;
        if (saved && ('offsetX' in saved)) this.settings.offsetX = this.normalizeOffset(saved.offsetX, this.settings.offsetX);
        if (saved && ('offsetY' in saved)) this.settings.offsetY = this.normalizeOffset(saved.offsetY, this.settings.offsetY);
        if (saved && ('size' in saved)) this.settings.size = this.normalizeSize(saved.size, this.settings.size);
        if (saved?.visibilityMode === 'always' || saved?.visibilityMode === 'button') {
          this.settings.visibilityMode = saved.visibilityMode;
        }
        if (saved?.smartThemeDetection !== undefined) {
          this.settings.smartThemeDetection = saved.smartThemeDetection === true || saved.smartThemeDetection === 'true';
        }
      } catch {}
    }
  }

  private saveSettings(): void {
    try {
      const settingsApi = acode.require('settings');
      if (!settingsApi?.value) return;
      if (!settingsApi.value[plugin.id]) settingsApi.value[plugin.id] = {};
      settingsApi.value[plugin.id].position = this.settings.position;
      settingsApi.value[plugin.id].renderMode = this.settings.renderMode;
      settingsApi.value[plugin.id].offsetX = this.settings.offsetX;
      settingsApi.value[plugin.id].offsetY = this.settings.offsetY;
      settingsApi.value[plugin.id].size = this.settings.size;
      settingsApi.value[plugin.id].visibilityMode = this.settings.visibilityMode;
      settingsApi.value[plugin.id].smartThemeDetection = this.settings.smartThemeDetection;
      settingsApi.update?.(false);
    } catch {
      // ignore
    }
  }

  private injectStyles(): void {
    if (this.styleEl) return;
    const css = typeof styleText === 'string' ? styleText : String((styleText as any)?.default ?? styleText ?? '');
    this.styleEl = document.createElement('style');
    this.styleEl.id = 'acode-plugin-minimap-style';
    this.styleEl.textContent = css;
    document.head.appendChild(this.styleEl);
  }

  private setupSideButton(): void {
    if (this.sideButton) {
      this.applyVisibility();
      return;
    }

    try {
      const SideButton = acode.require('sideButton');
      this.sideButton = SideButton({
        text: 'MiniMap',
        icon: 'acode-minimap-no-icon',
        backgroundColor: '#000000',
        textColor: '#ffffff',
        onclick: () => this.toggleMinimap(),
      });
      if (this.sideButtonTimer !== null) {
        window.clearTimeout(this.sideButtonTimer);
        this.sideButtonTimer = null;
      }
      this.applyVisibility();
    } catch {
      // Acode sideButton API not ready yet; retry shortly (bounded)
      if (this.sideButtonTimer === null && this.sideButtonRetries < 12) {
        this.sideButtonRetries += 1;
        this.sideButtonTimer = window.setTimeout(() => {
          this.sideButtonTimer = null;
          this.setupSideButton();
        }, 500);
      }
    }
  }

  private toggleMinimap(): void {
    this.minimapVisible = !this.minimapVisible;
    this.applyVisibility();
  }

  private applyVisibility(): void {
    const showMinimap = this.settings.visibilityMode === 'always' || this.minimapVisible;
    this.minimap?.setVisible(showMinimap);

    if (this.settings.visibilityMode === 'button') {
      this.sideButton?.show?.();
    } else {
      this.sideButton?.hide?.();
    }
  }

  private getEditorManager(): any {
    try {
      return (typeof editorManager !== 'undefined' && editorManager) || acode.require('editorManager');
    } catch {
      return (typeof editorManager !== 'undefined' && editorManager) || null;
    }
  }

  private getActiveEditor(): any {
    const em = this.getEditorManager();
    return em?.editor || null;
  }

  private bindEditorManager(): void {
    const em = this.getEditorManager();
    if (!em?.on) return;

    this.onSwitchFile = () => {
      this.attachToEditor();
      this.minimap?.scheduleRender();
    };

    const events = ['switch-file', 'file-loaded', 'rename-file', 'file-content-changed', 'save-file'];
    for (const eventName of events) {
      try { em.on(eventName, this.onSwitchFile); } catch {}
    }
  }

  private unbindEditorManager(): void {
    const em = this.getEditorManager();
    if (!em?.off || !this.onSwitchFile) return;
    const events = ['switch-file', 'file-loaded', 'rename-file', 'file-content-changed', 'save-file'];
    for (const eventName of events) {
      try { em.off(eventName, this.onSwitchFile); } catch {}
    }
    this.onSwitchFile = null;
  }

  private attachToEditor(forceRecreate = false): void {
    const editor = this.getActiveEditor();
    if (!editor) {
      this.scheduleRetry();
      return;
    }

    if (this.minimap) {
      const sameEditor = this.minimap.getEditor() === editor;
      const connected = this.minimap.isConnectedToEditor(editor);
      if (!forceRecreate && sameEditor && connected) {
        this.minimap.setPosition(this.settings.position);
        this.minimap.setRenderMode(this.settings.renderMode);
        this.minimap.setOffsets(this.settings.offsetX, this.settings.offsetY);
        this.minimap.setSizePercent(this.settings.size);
        this.minimap.scheduleRender();
        this.retryCount = 0;
        return;
      }
      this.minimap.destroy();
      this.minimap = null;
    }

    try {
      this.minimap = new MiniMap(editor, this.settings.position, this.settings.renderMode, this.settings.offsetX, this.settings.offsetY, this.settings.size, this.settings.smartThemeDetection);
      this.applyVisibility();
      this.retryCount = 0;
      console.log('[MiniMap] Attached to editor', {
        hasAce: !!(editor?.session && editor?.renderer),
        hasCM: !!(editor?.state?.doc && (editor?.scrollDOM || editor?.dom)),
        container: !!(editor?.container || editor?.dom)
      });
    } catch (err) {
      console.error('[MiniMap] Failed to initialize minimap:', err);
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null) return;
    if (this.retryCount > 120) return; // ~60s
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      this.retryCount += 1;
      this.attachToEditor();
    }, 500);
  }

  private observeDom(): void {
    if (this.mutationObserver || typeof MutationObserver === 'undefined') return;
    this.mutationObserver = new MutationObserver(() => {
      const editor = this.getActiveEditor();
      if (!editor) return;
      if (!this.minimap || !this.minimap.isConnectedToEditor(editor)) {
        this.attachToEditor();
      }
    });
    this.mutationObserver.observe(document.body, { childList: true, subtree: true });
  }

  public updateSetting(key: string, value: unknown): void {
    if (key === 'position' && (value === 'top-right' || value === 'bottom-right' || value === 'top-left' || value === 'bottom-left')) {
      this.settings.position = value;
      this.minimap?.setPosition(value);
      this.minimap?.scheduleRender();
      this.saveSettings();
      return;
    }
    if (key === 'renderMode' && (value === 'blocks' || value === 'text')) {
      this.settings.renderMode = value;
      this.minimap?.setRenderMode(value);
      this.minimap?.scheduleRender();
      this.saveSettings();
      return;
    }
    if (key === 'offsetX') {
      this.settings.offsetX = this.normalizeOffset(value, this.settings.offsetX);
      this.minimap?.setOffsets(this.settings.offsetX, this.settings.offsetY);
      this.saveSettings();
      return;
    }
    if (key === 'offsetY') {
      this.settings.offsetY = this.normalizeOffset(value, this.settings.offsetY);
      this.minimap?.setOffsets(this.settings.offsetX, this.settings.offsetY);
      this.saveSettings();
      return;
    }
    if (key === 'size') {
      this.settings.size = this.normalizeSize(value, this.settings.size);
      this.minimap?.setSizePercent(this.settings.size);
      this.minimap?.scheduleRender();
      this.saveSettings();
      return;
    }
    if (key === 'visibilityMode' && (value === 'always' || value === 'button')) {
      this.settings.visibilityMode = value;
      this.minimapVisible = false;
      this.applyVisibility();
      this.saveSettings();
    }
    if (key === 'smartThemeDetection') {
      this.settings.smartThemeDetection = value === true || value === 'true';
      this.minimap?.setSmartThemeDetection(this.settings.smartThemeDetection);
      this.saveSettings();
    }
  }

  public getSettings(): any {
    this.loadSettings();
    // Also try to attach when user opens settings (handy if init timing was odd)
    this.attachToEditor();
    this.minimap?.scheduleRender();
    return {
      list: [
        {
          key: 'position',
          text: 'Minimap position',
          value: this.settings.position,
          info: 'Choose where the minimap appears in the editor.',
          select: [
            ['top-right', 'Top right'],
            ['bottom-right', 'Bottom right'],
            ['top-left', 'Top left'],
            ['bottom-left', 'Bottom left']
          ] as [string, string][]
        },
        {
          key: 'renderMode',
          text: 'Minimap style',
          value: this.settings.renderMode,
          info: 'Show simplified blocks or actual tiny code text.',
          select: [
            ['blocks', 'Simplified blocks'],
            ['text', 'Actual code (tiny)']
          ] as [string, string][]
        },
        {
          key: 'offsetX',
          text: 'Horizontal offset (px)',
          value: this.settings.offsetX,
          info: 'Move minimap left/right from the selected corner (0-200).',
          prompt: 'Horizontal offset in pixels (0-200)',
          promptType: 'number'
        },
        {
          key: 'offsetY',
          text: 'Vertical offset (px)',
          value: this.settings.offsetY,
          info: 'Move minimap up/down from the selected corner (0-200).',
          prompt: 'Vertical offset in pixels (0-200)',
          promptType: 'number'
        },
        {
          key: 'size',
          text: 'Minimap size (%)',
          value: this.settings.size,
          info: 'Scale the minimap size (50-200%).',
          prompt: 'Minimap size percentage (50-200)',
          promptType: 'number'
        },
        {
          key: 'visibilityMode',
          text: 'Show minimap',
          value: this.settings.visibilityMode,
          info: 'Always show the minimap, or toggle it with the side button.',
          select: [
            ['always', 'Always visible'],
            ['button', 'Toggle with side button']
          ] as [string, string][]
        },
        {
          key: 'smartThemeDetection',
          text: 'Smart theme colour detection',
          value: this.settings.smartThemeDetection,
          info: 'Predict colours for unknown syntax elements based on known theme colours. When enabled, the minimap learns colours from visible tokens and applies them to similar elements.',
        }
      ],
      cb: (key: string, value: unknown) => {
        this.updateSetting(key, value);
      }
    };
  }

  public async destroy(): Promise<void> {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.initInterval !== null) {
      window.clearInterval(this.initInterval);
      this.initInterval = null;
    }
    if (this.sideButtonTimer !== null) {
      window.clearTimeout(this.sideButtonTimer);
      this.sideButtonTimer = null;
    }
    this.sideButton?.hide?.();
    this.sideButton = null;
    this.unbindEditorManager();
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
    if (this.minimap) {
      this.minimap.destroy();
      this.minimap = null;
    }
    if (this.styleEl) {
      this.styleEl.remove();
      this.styleEl = null;
    }
  }
}

if (window.acode) {
  const acodePlugin = new MiniMapPlugin();
  acode.setPluginInit(
    plugin.id,
    async (baseUrl: string, $page: any, { cacheFileUrl, cacheFile }: any) => {
      if (!baseUrl.endsWith('/')) baseUrl += '/';
      acodePlugin.baseUrl = baseUrl;
      await acodePlugin.init($page, cacheFile, cacheFileUrl);
    },
    acodePlugin.getSettings()
  );
  acode.setPluginUnmount(plugin.id, () => {
    void acodePlugin.destroy();
  });
}
