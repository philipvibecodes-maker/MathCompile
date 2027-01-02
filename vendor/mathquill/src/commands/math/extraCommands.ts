// ============================================================================
//  extraCommands.ts — MathCompile's added LaTeX commands
// ============================================================================
//
// Everything in this file is a *pure addition* on top of upstream MathQuill:
// whole new LatexCmds/CharCmds and their helper classes, concatenated after
// every upstream source in SOURCES_FULL so it can reference any upstream
// symbol (MathCommand, Style, Fraction, Bracket, Parser, ...). It sits before
// environments.ts because environments registers boundless integrals via the
// boundlessIntegral() helper defined here — keep this order.
//
// Modifications *inside* upstream code can't live here — those stay inline in
// their files and are tagged `// MATHCOMPILE:` (grep that marker, plus this
// file and environments.ts, for the complete local patch surface).
//
// NOTE: this file is in SOURCES_BASIC too — anything in it must only use
// symbols from BASE_SOURCES + math.ts + basicSymbols.ts + commands.ts (the
// "defined here, not advancedSymbols.ts" comments flag that constraint).

//======================================================================
//  Fonts (\mathcal \mathfrak \boldsymbol \mathbfit …)
//======================================================================

// MATHCOMPILE: typed \mathcal opens the pending `\mathcal{arg}` input
// like \mathbb — before, it rendered an invisible-boundary Style block
// and `}` just hopped out, so the typed command looked nothing like its
// latex. Parse/serialize still land on the plain Style node; the
// script shapes come from the KaTeX_Caligraphic webfont in math.less.
LatexCmds.mathcal = () =>
  new (class extends Style {
    constructor() {
      super(
        '\\mathcal',
        'span',
        { class: 'mq-caligraphic mq-font' },
        'Calligraphic Font'
      );
    }
    createLeftOf(cursor: Cursor) {
      var input = new FontArgInput('mathcal');
      if (this.replacedFragment) input.replaces(this.replacedFragment);
      input.createLeftOf(cursor);
    }
  })();
LatexCmds.mathscr = () =>
  new Style(
    '\\mathscr',
    'span',
    { class: 'mq-caligraphic mq-font' },
    'Script Font'
  );
LatexCmds.mathfrak = () =>
  new Style(
    '\\mathfrak',
    'span',
    { class: 'mq-fraktur mq-font' },
    'Fraktur Font'
  );
// \bold in math mode is boldmath — serialized canonically as \mathbf
LatexCmds.bold = () =>
  new Style('\\mathbf', 'b', { class: 'mq-font' }, 'Bold Font');

// Bold-symbol font wrappers.
LatexCmds.boldsymbol = () =>
  new Style(
    '\\boldsymbol',
    'span',
    { class: 'mq-non-leaf mq-bf mq-it' },
    'Bold Symbol'
  );
LatexCmds.pmb = () =>
  new Style('\\pmb', 'span', { class: 'mq-non-leaf mq-bf' }, 'Poor Mans Bold');
LatexCmds.bm = () =>
  new Style('\\bm', 'span', { class: 'mq-non-leaf mq-bf mq-it' }, 'Bold');
LatexCmds.mathbfit = () =>
  new Style(
    '\\mathbfit',
    'span',
    { class: 'mq-non-leaf mq-bf mq-it' },
    'Bold Italic'
  );

//======================================================================
//  Boxes, colors, links (\boxed \fbox \framebox \color \colorbox \fcolorbox \href)
//======================================================================

// \boxed{...} — content with a drawn frame.
LatexCmds.boxed = () =>
  new Style(
    '\\boxed',
    'span',
    { class: 'mq-non-leaf mq-boxed' },
    'Boxed'
  );

// \color{color}math is the declaration form of \textcolor — it
// canonicalizes to \textcolor{color}{math} (the next block is colored).
LatexCmds.color = LatexCmds.textcolor;


// \colorbox{color}{math} — a filled box around content; the color arg is
// raw text like \textcolor's, emitted back verbatim.
LatexCmds.colorbox = class extends MathCommand {
  color = '';
  model = '';
  // Parser-only command: typing '\colorbox' in the command input can't
  // supply a color argument, so typed insertion is a no-op (same
  // convention as \textcolor).
  createLeftOf() {}
  numBlocks() {
    return 1 as const;
  }
  parser() {
    var self = this;
    return Parser.optWhitespace
      .then(Parser.regex(/^\[[a-zA-Z]+\]/).or(Parser.succeed('')))
      .then(function (model: string) {
        if (model) self.model = model.slice(1, -1);
        return Parser.string('{')
          .then(Parser.regex(/^[#\w\s.,()%-]*/))
          .skip(Parser.string('}'));
      })
      .then((color: string) => {
        self.color = color;
        self.domView = new DOMView(1, (blocks) =>
          h.block(
            'span',
            { class: 'mq-colorbox', style: 'background-color:' + color },
            blocks[0]
          )
        );
        return super.parser();
      });
  }
  latexRecursive(ctx: LatexContext) {
    this.checkCursorContextOpen(ctx);
    ctx.uncleanedLatex +=
      '\\colorbox' +
      (this.model ? '[' + this.model + ']' : '') +
      '{' +
      this.color +
      '}{';
    this.blocks![0].latexRecursive(ctx);
    ctx.uncleanedLatex += '}';
    this.checkCursorContextClose(ctx);
  }
  isStyleBlock() {
    return true;
  }
};

// \fcolorbox{frame}{bg}{math} — framed + filled box; two raw color args.
LatexCmds.fcolorbox = class extends MathCommand {
  frameColor = '';
  bgColor = '';
  model = '';
  // Parser-only command: typing '\fcolorbox' in the command input can't
  // supply color arguments, so typed insertion is a no-op (same
  // convention as \textcolor).
  createLeftOf() {}
  numBlocks() {
    return 1 as const;
  }
  parser() {
    var self = this;
    var colorGroup = Parser.string('{')
      .then(Parser.regex(/^[#\w\s.,()%-]*/))
      .skip(Parser.string('}'));
    return Parser.optWhitespace
      .then(Parser.regex(/^\[[a-zA-Z]+\]/).or(Parser.succeed('')))
      .then(function (model: string) {
        if (model) self.model = model.slice(1, -1);
        return colorGroup;
      })
      .then((frame: string) => {
        self.frameColor = frame;
        return colorGroup;
      })
      .then((bg: string) => {
        self.bgColor = bg;
        self.domView = new DOMView(1, (blocks) =>
          h.block(
            'span',
            {
              class: 'mq-fcolorbox',
              style:
                'border:1px solid ' +
                self.frameColor +
                ';background-color:' +
                bg
            },
            blocks[0]
          )
        );
        return super.parser();
      });
  }
  latexRecursive(ctx: LatexContext) {
    this.checkCursorContextOpen(ctx);
    ctx.uncleanedLatex +=
      '\\fcolorbox' +
      (this.model ? '[' + this.model + ']' : '') +
      '{' +
      this.frameColor +
      '}{' +
      this.bgColor +
      '}{';
    this.blocks![0].latexRecursive(ctx);
    ctx.uncleanedLatex += '}';
    this.checkCursorContextClose(ctx);
  }
  isStyleBlock() {
    return true;
  }
};

// \href{url}{math} — link wrapper; the url arg is raw text.
LatexCmds.href = class extends MathCommand {
  url = '';
  // Parser-only command: typing '\href' in the command input can't
  // supply a url argument, so typed insertion is a no-op (same
  // convention as \textcolor).
  createLeftOf() {}
  numBlocks() {
    return 1 as const;
  }
  parser() {
    var self = this;
    return Parser.optWhitespace
      .then(Parser.string('{'))
      .then(Parser.regex(/^[^{}]*/))
      .skip(Parser.string('}'))
      .then((url: string) => {
        self.url = url;
        self.domView = new DOMView(1, (blocks) =>
          h.block('span', { class: 'mq-href' }, blocks[0])
        );
        return super.parser();
      });
  }
  latexRecursive(ctx: LatexContext) {
    this.checkCursorContextOpen(ctx);
    ctx.uncleanedLatex += '\\href{' + this.url + '}{';
    this.blocks![0].latexRecursive(ctx);
    ctx.uncleanedLatex += '}';
    this.checkCursorContextClose(ctx);
  }
};

// \fbox/\framebox — boxed frames; \nicefrac canonicalizes to \frac.
LatexCmds.fbox = () =>
  new Style(
    '\\fbox',
    'span',
    { class: 'mq-non-leaf mq-fbox' },
    'Boxed'
  );

// \makebox[w][pos]{x} / \framebox[w][pos]{x} / \raisebox{d}[ht][dp]{x}
// — a content block preceded by up to two optional bracket args.
// (defined here, not advancedSymbols.ts: extraCommands.ts is in
// SOURCES_BASIC too, so the mathquill-basic bundle can use it)
function bindOptBracketCmd(ctrlSeq: string, maxOpt: number, speak: string) {
  return class extends MathCommand {
    optText = '';
    constructor() {
      super(
        ctrlSeq,
        new DOMView(1, (blocks) =>
          h('span', { class: 'mq-non-leaf' }, [
            h.block('span', {}, blocks[0])
          ])
        )
      );
    }
    parser() {
      var self = this;
      return Parser.regex(
        new RegExp('^(?:\\[[^\\]]*\\]){0,' + maxOpt + '}')
      )
        .then(function (opt: string) {
          self.optText = opt;
          return latexMathParser.block;
        })
        .map(function (b: MathBlock) {
          self.blocks = [b];
          b.adopt(self, 0, 0);
          return self;
        });
    }
    latexRecursive(ctx: LatexContext) {
      this.checkCursorContextOpen(ctx);
      ctx.uncleanedLatex += this.ctrlSeq + this.optText + '{';
      this.blocks![0].latexRecursive(ctx);
      ctx.uncleanedLatex += '}';
      this.checkCursorContextClose(ctx);
    }
  };
}

// \framebox keeps optional [width][pos] args like \makebox.
LatexCmds.framebox = bindOptBracketCmd('\\framebox', 2, 'frame box');

//======================================================================
//  Under/over scripts and braces (\underbrace \overset \underset \stackrel)
//======================================================================

// \underbrace{x}_{label} / \overbrace{x}^{label} — the label lands as an
// ordinary sibling SupSub (same pattern as boundless integral bounds),
// so only the grouping command itself is needed here.
LatexCmds.underbrace = () =>
  new Style(
    '\\underbrace',
    'span',
    { class: 'mq-non-leaf mq-underbrace' },
    'Underbrace'
  );
LatexCmds.overbrace = () =>
  new Style(
    '\\overbrace',
    'span',
    { class: 'mq-non-leaf mq-overbrace' },
    'Overbrace'
  );

// \overset{label}{base} stacks a small label above; \underset below;
// \stackrel is the plain-TeX name for \overset
LatexCmds.overset = class extends MathCommand {
  ctrlSeq = '\\overset';
  domView = new DOMView(2, (blocks) =>
    h('span', { class: 'mq-non-leaf mq-overunderset' }, [
      h.block('span', { class: 'mq-overscript' }, blocks[0]),
      h.block('span', {}, blocks[1])
    ])
  );
};
LatexCmds.stackrel = LatexCmds.overset;
LatexCmds.underset = class extends MathCommand {
  ctrlSeq = '\\underset';
  domView = new DOMView(2, (blocks) =>
    h('span', { class: 'mq-non-leaf mq-overunderset' }, [
      h.block('span', {}, blocks[1]),
      h.block('span', { class: 'mq-overscript' }, blocks[0])
    ])
  );
};

//======================================================================
//  Modular arithmetic (\pmod \pod \bmod \mod)
//======================================================================

// \pmod{m} / \pod{m} — parenthesized (mod m) / (m); \bmod is the
// binary mod operator
LatexCmds.pmod = () =>
  new MathCommand(
    '\\pmod',
    new DOMView(1, (blocks) =>
      h('span', { class: 'mq-non-leaf' }, [
        h('span', {}, [h.text('(mod\u00a0')]),
        h.block('span', {}, blocks[0]),
        h('span', {}, [h.text(')')])
      ])
    ),
    ['mod(', ')']
  );
LatexCmds.pod = () =>
  new MathCommand(
    '\\pod',
    new DOMView(1, (blocks) =>
      h('span', { class: 'mq-non-leaf' }, [
        h('span', {}, [h.text('(')]),
        h.block('span', {}, blocks[0]),
        h('span', {}, [h.text(')')])
      ])
    ),
    ['(', ')']
  );
// Both command names insert the same binary operator and serialize as \bmod.
LatexCmds.mod = LatexCmds.bmod = bindBinaryOperator('\\bmod ', 'mod', 'binary mod');

//======================================================================
//  Integrals — boundless signs (\iint \antid \oiint \oiiint \iiint …)
//======================================================================

const U_DOUBLE_INTEGRAL = '\u222C';

// Boundless integral signs for indefinite integrals: `\iint` and
// `\antid` render a bare ∫ — neither carries blocks, so the integrand
// types linearly (`\antid x dx`, `\iint f dx dy`) and `_`/`^` may still
// grow an ordinary sibling SupSub for bounds. `\antid` is a MathCompile
// insertion alias: the app maps it to `\int` at compile time; `\iint`
// parses to Integrate in the compute engine on its own.
//
// BoundlessIntegral is its own class so left-scanning code (a typed `/`
// wrapping the preceding run into a numerator) can stop at the sign —
// for a SummationNotation like `\sum` the scan already breaks there, and
// a boundless ∫ should behave the same way.
class BoundlessIntegral extends MQSymbol {}

const boundlessIntegral = (ctrlSeq: string, glyph: string, speak: string) => {
  return () =>
    new BoundlessIntegral(
      ctrlSeq,
      // MATHCOMPILE: mq-boundless-int distinguishes these from \int
      // (a SummationNotation) for \operatorname spacing in math.less
      h('span', { class: 'mq-int mq-boundless-int' }, [
        h('big', {}, [h.entityText(glyph)])
      ]) as HTMLElement,
      undefined,
      speak
    );
};

LatexCmds['∬'] = LatexCmds.iint = boundlessIntegral(
  '\\iint ',
  U_DOUBLE_INTEGRAL,
  'double integral'
);
LatexCmds.antid = boundlessIntegral('\\antid ', U_INTEGRAL, 'antiderivative');
LatexCmds['∯'] = LatexCmds.oiint = boundlessIntegral(
  '\\oiint ',
  '∯',
  'surface integral'
);
LatexCmds['∰'] = LatexCmds.oiiint = boundlessIntegral(
  '\\oiiint ',
  '∰',
  'volume integral'
);

// \iiint \idotsint \ointctrclockwise \varointclockwise — boundless
// integral signs like \iint.
LatexCmds['∭'] = LatexCmds.iiint = boundlessIntegral(
  '\\iiint ',
  '&#8749;',
  'triple integral'
);
LatexCmds.idotsint = boundlessIntegral(
  '\\idotsint ',
  '&#8944;',
  'dots integral'
);
LatexCmds['∳'] = LatexCmds.ointctrclockwise = boundlessIntegral(
  '\\ointctrclockwise ',
  '&#8755;',
  'counterclockwise contour integral'
);
LatexCmds['∲'] = LatexCmds.varointclockwise = boundlessIntegral(
  '\\varointclockwise ',
  '&#8754;',
  'clockwise contour integral'
);

//======================================================================
//  Fractions (\cfrac \tfrac \nicefrac \dbinom \tbinom)
//======================================================================

// \cfrac[lcr] takes an optional alignment arg before the two
// fraction blocks — consume it so [l] can't parse as a { [ } { l ]
// "fraction". Serialized canonically as \frac like \dfrac/\tfrac.
LatexCmds.cfrac = class extends Fraction {
  parser() {
    var self = this;
    return Parser.regex(/^\[(?:[lcr])\]/)
      .or(Parser.succeed(''))
      .then(function () {
        return Fraction.prototype.parser.call(self);
      });
  }
};

// \tfrac serializes canonically as \frac (same as \dfrac/\cfrac);
// \dbinom/\tbinom likewise as \binom
LatexCmds.tfrac = LatexCmds.frac;
LatexCmds.dbinom = LatexCmds.tbinom = LatexCmds.binom;

LatexCmds.nicefrac = LatexCmds.frac;

//======================================================================
//  Accents and diacritics (\ddot \widehat \` \~ \check \breve …)
//======================================================================

LatexCmds.ddot = () =>
  new DiacriticAbove('\\ddot', h.text('¨'), ['ddot(', ')']);
LatexCmds.dddot = () =>
  new DiacriticAbove('\\dddot', h.text('...'), ['dddot(', ')']);

// \widehat is the wide variant of \hat; render it with the same atom
// (serializes back as \hat).
LatexCmds.widehat = LatexCmds.hat;

class DiacriticBelow extends DiacriticAbove {
  constructor(ctrlSeq: string, html: ChildNode, textTemplate?: string[]) {
    super(ctrlSeq, html, textTemplate);
    this.domView = new DOMView(1, (blocks) =>
      h('span', { class: 'mq-non-leaf' }, [
        h.block('span', { class: 'mq-diacritic-stem' }, blocks[0]),
        h('span', { class: 'mq-diacritic-below' }, [html])
      ])
    );
  }
}

// Escaped single-char accents (registered under their backslash-escaped
// ctrlSeq). `\'` intentionally falls back to the bare ' prime — TeX's
// acute accent is available as \acute.
LatexCmds['\\`'] = () =>
  new DiacriticAbove('\\`', h.text('`'), ['grave(', ')']);
LatexCmds['\\"'] = () =>
  new DiacriticAbove('\\"', h.text('¨'), ['umlaut(', ')']);
LatexCmds['\\~'] = () =>
  new DiacriticAbove('\\~', h.text('~'), ['tilde(', ')']);
LatexCmds['\\='] = () =>
  new DiacriticAbove('\\=', h.text('¯'), ['bar(', ')']);
LatexCmds['\\.'] = () =>
  new DiacriticAbove('\\.', h.text('˙'), ['dot(', ')']);
LatexCmds['\\^'] = () =>
  new DiacriticAbove('\\^', h.text('^'), ['hat(', ')']);

// Arrow/segment diacritics and group marks.
LatexCmds.overleftharpoon = () =>
  new DiacriticAbove('\\overleftharpoon', h.text('↼'), ['overleft harpoon(', ')']);
LatexCmds.overrightharpoon = () =>
  new DiacriticAbove('\\overrightharpoon', h.text('⇀'), ['overright harpoon(', ')']);
LatexCmds.overlinesegment = () =>
  new DiacriticAbove('\\overlinesegment', h.text('―'), ['overline segment(', ')']);
LatexCmds.underleftarrow = () =>
  new DiacriticBelow('\\underleftarrow', h.text('←'), ['underleftarrow(', ')']);
LatexCmds.underrightarrow = () =>
  new DiacriticBelow('\\underrightarrow', h.text('→'), ['underrightarrow(', ')']);
// One-block under/over marks that draw an arc glyph above or below
// their argument (\overgroup, \overbracket, \wideparen, …).
// \underbrace/\overbrace are NOT registered here — the Style-based
// versions near the top own those names.
class UnderOverBrace extends MathCommand {
  constructor(ctrlSeq: string, below: boolean, glyph?: string) {
    super();
    this.ctrlSeq = ctrlSeq;
    var mark = h('span', { class: 'mq-underbrace-arc' }, [
      h.text(glyph || (below ? '⏟' : '⏞'))
    ]);
    this.domView = new DOMView(1, (blocks) =>
      h('span', { class: 'mq-non-leaf mq-underoverbrace' }, below
        ? [h.block('span', {}, blocks[0]), mark]
        : [mark, h.block('span', {}, blocks[0])]
      )
    );
  }
}
LatexCmds.overgroup = () => new UnderOverBrace('\\overgroup', false);
LatexCmds.undergroup = () => new UnderOverBrace('\\undergroup', true);
LatexCmds.overbracket = () =>
  new UnderOverBrace('\\overbracket', false, '⎴');
LatexCmds.underbracket = () =>
  new UnderOverBrace('\\underbracket', true, '⎵');
LatexCmds.underparen = () =>
  new UnderOverBrace('\\underparen', true, '⏝');
LatexCmds.overparen = () =>
  new UnderOverBrace('\\overparen', false, '⏜');
// \wideparen is amssymb's name for the same glyph as \overparen.

LatexCmds.wideparen = () =>
  new UnderOverBrace('\\wideparen', false, '⏜');

// Word-form accents missing upstream (the bare-word variants of the
// escaped accents \' \` \v \u and \ddddot).
LatexCmds.check = () =>
  new DiacriticAbove('\\check', h.text('ˇ'), ['check(', ')']);
LatexCmds.breve = () =>
  new DiacriticAbove('\\breve', h.text('˘'), ['breve(', ')']);
LatexCmds.acute = () =>
  new DiacriticAbove('\\acute', h.text('´'), ['acute(', ')']);
LatexCmds.grave = () =>
  new DiacriticAbove('\\grave', h.text('`'), ['grave(', ')']);
LatexCmds.ddddot = () =>
  new DiacriticAbove('\\ddddot', h.text('....'), ['ddddot(', ')']);
LatexCmds.overleftharp = () =>
  new DiacriticAbove('\\overleftharp', h.text('↼'), ['overleft harp(', ')']);
LatexCmds.overrightharp = () =>
  new DiacriticAbove('\\overrightharp', h.text('⇀'), ['overright harp(', ')']);

// Physics bra-ket notation: \bra{x} → ⟨x|, \ket{x} → |x⟩,
// \braket{x|y} → ⟨x|y⟩ (one block, | is content), \ketbra → |x⟩⟨y|.

//======================================================================
//  Extensible arrows (\xrightarrow \xmapsto \xRightarrow …)
//======================================================================

// \xrightarrow{label} / \xleftarrow / \xmapsto and friends — a small
// label over an extensible-looking arrow; the arrow is a fixed glyph.
// \xrightarrow[under]{over} puts a second label below the arrow
// (amsmath), parsed like \sqrt[n]{x}'s optional block.
class XArrowWithUnder extends MathCommand {
  constructor(ctrlSeq: string, arrow: string) {
    super(
      ctrlSeq,
      new DOMView(2, (blocks) =>
        h('span', { class: 'mq-non-leaf mq-overunderset' }, [
          h.block('span', { class: 'mq-overscript' }, blocks[1]),
          h('span', { class: 'mq-xarrow' }, [h.text(arrow)]),
          h.block('span', { class: 'mq-underscript' }, blocks[0])
        ])
      )
    );
  }
  latexRecursive(ctx: LatexContext) {
    this.checkCursorContextOpen(ctx);
    ctx.uncleanedLatex += this.ctrlSeq + '[';
    this.getEnd(L).latexRecursive(ctx);
    ctx.uncleanedLatex += ']{';
    this.getEnd(R).latexRecursive(ctx);
    ctx.uncleanedLatex += '}';
    this.checkCursorContextClose(ctx);
  }
}
function bindArrowLabelCmd(ctrlSeq: string, arrow: string) {
  return () =>
    new (class extends MathCommand {
      constructor() {
        super(
          ctrlSeq,
          new DOMView(1, (blocks) =>
            h('span', { class: 'mq-non-leaf mq-overunderset' }, [
              h.block('span', { class: 'mq-overscript' }, blocks[0]),
              h('span', { class: 'mq-xarrow' }, [h.text(arrow)])
            ])
          )
        );
      }
      parser() {
        var self = this;
        return latexMathParser.optBlock
          .then(function (optBlock) {
            return latexMathParser.block.map(function (block) {
              var xa = new XArrowWithUnder(ctrlSeq, arrow);
              xa.blocks = [optBlock, block];
              optBlock.adopt(xa, 0, 0);
              block.adopt(xa, optBlock, 0);
              return xa;
            });
          })
          .or(super.parser())
          .or(
            Parser.succeed(
              new VanillaSymbol(
                ctrlSeq + ' ',
                h.text(arrow),
                ctrlSeq.slice(1)
              ) as MQNode | Fragment
            )
          );
      }
    })();
}
LatexCmds.xrightarrow = bindArrowLabelCmd('\\xrightarrow', '⟶');
LatexCmds.xleftarrow = bindArrowLabelCmd('\\xleftarrow', '⟵');
LatexCmds.xmapsto = bindArrowLabelCmd('\\xmapsto', '⟼');
LatexCmds.xRightarrow = bindArrowLabelCmd('\\xRightarrow', '⟹');
LatexCmds.xLeftarrow = bindArrowLabelCmd('\\xLeftarrow', '⟸');
LatexCmds.xLeftrightarrow = bindArrowLabelCmd('\\xLeftrightarrow', '⟺');
LatexCmds.xleftrightarrow = bindArrowLabelCmd('\\xleftrightarrow', '⟷');
LatexCmds.xhookleftarrow = bindArrowLabelCmd('\\xhookleftarrow', '↩');
LatexCmds.xhookrightarrow = bindArrowLabelCmd('\\xhookrightarrow', '↪');
LatexCmds.xrightharpoondown = bindArrowLabelCmd('\\xrightharpoondown', '⇀');
LatexCmds.xrightharpoonup = bindArrowLabelCmd('\\xrightharpoonup', '⇁');
LatexCmds.xleftharpoondown = bindArrowLabelCmd('\\xleftharpoondown', '↽');
LatexCmds.xleftharpoonup = bindArrowLabelCmd('\\xleftharpoonup', '↼');
LatexCmds.xrightleftharpoons = bindArrowLabelCmd('\\xrightleftharpoons', '⇌');
LatexCmds.xleftrightharpoons = bindArrowLabelCmd('\\xleftrightharpoons', '⇋');
LatexCmds.xLongrightarrow = bindArrowLabelCmd('\\xLongrightarrow', '⟶');
LatexCmds.xLongleftarrow = bindArrowLabelCmd('\\xLongleftarrow', '⟵');
LatexCmds.xtwoheadrightarrow = bindArrowLabelCmd('\\xtwoheadrightarrow', '↠');
LatexCmds.xtwoheadleftarrow = bindArrowLabelCmd('\\xtwoheadleftarrow', '↞');
LatexCmds.xtofrom = bindArrowLabelCmd('\\xtofrom', '⇄');

// \cancel \bcancel \xcancel — struck-through content.

//======================================================================
//  Cancels (\cancel \bcancel \xcancel \cancelto)
//======================================================================

function bindCancelCmd(ctrlSeq: string, cls: string) {
  return () =>
    new MathCommand(
      ctrlSeq,
      new DOMView(1, (blocks) =>
        h('span', { class: 'mq-non-leaf mq-cancel ' + cls }, [
          h.block('span', {}, blocks[0])
        ])
      )
    );
}
// \cancelto{result}{expr} — content struck through with an arrow
// pointing at the result term.
LatexCmds.cancelto = () =>
  new MathCommand(
    '\\cancelto',
    new DOMView(2, (blocks) =>
      h('span', { class: 'mq-non-leaf mq-cancel mq-cancelto' }, [
        h.block('span', { class: 'mq-cancelto-target' }, blocks[0]),
        h('span', { class: 'mq-cancelto-expression' }, [
          h.block('span', {}, blocks[1]),
          h(
            'svg',
            {
              'aria-hidden': 'true',
              preserveAspectRatio: 'none',
              viewBox: '0 0 100 100'
            },
            [
              h('path', {
                d: 'M 3 95 L 96 5 M 84 5 L 96 5 L 96 20',
                'vector-effect': 'non-scaling-stroke'
              })
            ]
          )
        ])
      ])
    )
  );
LatexCmds.cancel = bindCancelCmd('\\cancel', 'mq-cancel-forward');
LatexCmds.bcancel = bindCancelCmd('\\bcancel', 'mq-cancel-back');
LatexCmds.xcancel = bindCancelCmd('\\xcancel', 'mq-cancel-both');

//======================================================================
//  Delimiters (\langle \lVert \bra \big \bigl \middle \[)
//======================================================================

// Typed \langle auto-pairs like every Bracket; a standalone \langle x
// parses as a plain ⟨ symbol because a one-sided Bracket fails its own
// parser and blanks the field. Same for \rangle, \lVert, \rVert below.
class StandaloneBracket extends Bracket {
  parseSymbol: VanillaSymbol;
  constructor(
    side: BracketSide,
    open: string,
    close: string,
    ctrlSeq: string,
    end: string,
    mathspeak: string
  ) {
    super(side, open, close, ctrlSeq, end);
    this.parseSymbol = new VanillaSymbol(
      ctrlSeq,
      h.entityText(side === L ? open : close),
      mathspeak
    );
  }
  parser() {
    return Parser.succeed(this.parseSymbol) as Parser<MQNode | Fragment>;
  }
}
LatexCmds.langle = () =>
  new StandaloneBracket(
    L,
    '&lang;',
    '&rang;',
    '\\langle ',
    '\\rangle ',
    'left angle bracket'
  );
LatexCmds.rangle = () =>
  new StandaloneBracket(
    R,
    '&lang;',
    '&rang;',
    '\\rangle ',
    '\\langle ',
    'right angle bracket'
  );

LatexCmds.lVert = () =>
  new StandaloneBracket(
    L,
    '&#8741;',
    '&#8741;',
    '\\lVert ',
    '\\rVert ',
    'left norm'
  );
LatexCmds.rVert = () =>
  new StandaloneBracket(
    R,
    '&#8741;',
    '&#8741;',
    '\\rVert ',
    '\\lVert ',
    'right norm'
  );

// MATHCOMPILE: \| is shorthand for \lVert — typed, it inserts the same
// auto-pairing norm bracket \lVert does (serializes
// \left\lVert…\right\rVert). A pasted \| keeps the standalone ‖ symbol
// (MQSymbol's succeed-self parser) so \|v\| round-trips — a second \|
// would otherwise serialize \lVert, and \lVert…\lVert reads as two
// left delimiters to the compiler. Overrides the basicSymbols.ts \|
// binding.
class NormPipeAlias extends VanillaSymbol {
  createLeftOf(cursor: Cursor) {
    var brack = (LatexCmds.lVert as MQNodeBuilderOneParam)('\\|');
    if (this.replacedFragment)
      (brack as MathCommand).replaces(this.replacedFragment);
    brack.createLeftOf(cursor);
  }
}
LatexCmds['\\|'] = () =>
  new NormPipeAlias('\\| ', h.entityText('&#8741;'), 'norm');

function bindBraKet(ctrlSeq: string, open: string, close: string) {
  return () =>
    new MathCommand(
      ctrlSeq,
      new DOMView(1, (blocks) =>
        h('span', { class: 'mq-non-leaf' }, [
          h('span', { class: 'mq-bra-ket-delim' }, [h.entityText(open)]),
          h.block('span', {}, blocks[0]),
          h('span', { class: 'mq-bra-ket-delim' }, [h.entityText(close)])
        ])
      )
    );
}
LatexCmds.bra = bindBraKet('\\bra', '&lang;', '|');
LatexCmds.ket = bindBraKet('\\ket', '|', '&rang;');
LatexCmds.braket = () =>
  new MathCommand(
    '\\braket',
    new DOMView(1, (blocks) =>
      h('span', { class: 'mq-non-leaf' }, [
        h('span', { class: 'mq-bra-ket-delim' }, [h.entityText('&lang;')]),
        h.block('span', {}, blocks[0]),
        h('span', { class: 'mq-bra-ket-delim' }, [h.entityText('&rang;')])
      ])
    )
  );
LatexCmds.ketbra = () =>
  new MathCommand(
    '\\ketbra',
    new DOMView(2, (blocks) =>
      h('span', { class: 'mq-non-leaf' }, [
        h('span', { class: 'mq-bra-ket-delim' }, [h.text('|')]),
        h.block('span', {}, blocks[0]),
        h('span', { class: 'mq-bra-ket-delim' }, [
          h.entityText('&rang;'),
          h.entityText('&lang;')
        ]),
        h.block('span', {}, blocks[1]),
        h('span', { class: 'mq-bra-ket-delim' }, [h.text('|')])
      ])
    )
  );

// \big \Big \bigg \Bigg sized delimiters (with optional l/r/m suffix)
// and \middle — a sized-delimiter prefix consumes the following
// delimiter token and renders that glyph, keeping the prefix in the
// ctrlSeq so `\bigl(` serializes verbatim.
var DELIM_GLYPHS: { [token: string]: string } = {
  '(': '(',
  ')': ')',
  '[': '[',
  ']': ']',
  '{': '{',
  '}': '}',
  '|': '|',
  '<': '⟨',
  '>': '⟩',
  '/': '/',
  '.': '',
  '\\{': '{',
  '\\}': '}',
  '\\|': '‖',
  '\\langle': '⟨',
  '\\rangle': '⟩',
  '\\lVert': '‖',
  '\\rVert': '‖',
  '\\lceil': '⌈',
  '\\rceil': '⌉',
  '\\lfloor': '⌊',
  '\\rfloor': '⌋',
  '\\backslash': '\\',
  '\\ulcorner': '⌜',
  '\\urcorner': '⌝',
  '\\llcorner': '⌞',
  '\\lrcorner': '⌟',
  '\\uparrow': '↑',
  '\\downarrow': '↓',
  '\\updownarrow': '↕',
  '\\Uparrow': '⇑',
  '\\Downarrow': '⇓',
  '\\Updownarrow': '⇕'
};

class SizedDelimiter extends MQSymbol {
  prefix: string;
  constructor(prefix: string) {
    super();
    this.prefix = prefix;
  }
  // Parser-only command: typing '\bigl' in the command input can't
  // supply a delimiter token, so typed insertion is a no-op (same
  // convention as \textcolor / \big).
  createLeftOf() {}
  parser() {
    var self = this;
    return Parser.optWhitespace
      .then(Parser.regex(/^(?:\\[a-zA-Z]+|\\[^a-zA-Z\s]|[.()[\]{}/|<>])/))
      .map(function (delim) {
        // A \langle-style delimiter needs a trailing space in the
        // emitted ctrlSeq — otherwise `\Bigg\langle x` would serialize
        // as `\Bigg\langlex` and glue into an unknown command.
        self.ctrlSeq =
          self.prefix + delim + (/^\\[a-zA-Z]+$/.test(delim) ? ' ' : '');
        var glyph = DELIM_GLYPHS[delim];
        if (glyph === undefined) glyph = delim.replace(/^\\/, '');
        self.domView = new DOMView(0, () =>
          h('span', { class: 'mq-sized-delim' }, [h.text(glyph)])
        );
        return self;
      });
  }
}
(function () {
  ['big', 'Big', 'bigg', 'Bigg'].forEach(function (size) {
    ['l', 'r', 'm', ''].forEach(function (side) {
      LatexCmds[size + side] = function () {
        return new SizedDelimiter('\\' + size + side);
      };
    });
  });
  LatexCmds.middle = function () {
    return new SizedDelimiter('\\middle');
  };
})();

// \big| \Big| \bigg| \Bigg| — fixed-size delimiters. Parser-only (like
// \left): they render the delimiter glyph at a fixed scale and keep the
// full \big<delim> ctrlSeq so the latex round-trips.
const BIG_DELIM_SCALES: Record<string, string> = {
  big: '1.2',
  Big: '1.6',
  bigg: '2.1',
  Bigg: '2.6'
};
const BIG_DELIM_CHARS: Record<string, string> = {
  '(': '(',
  ')': ')',
  '[': '[',
  ']': ']',
  '|': '|',
  '.': '',
  '\\{': '{',
  '\\}': '}',
  '\\|': '‖',
  '\\langle': '⟨',
  '\\rangle': '⟩',
  '\\lVert': '‖',
  '\\rVert': '‖'
};
const BIG_DELIM_RE =
  /^(?:\\langle(?![a-zA-Z])|\\rangle(?![a-zA-Z])|\\lVert(?![a-zA-Z])|\\rVert(?![a-zA-Z])|\\\{|\\\}|\\[|.]|[()\[\]|.])/;
class BigDelim extends MathCommand {
  sizeSeq = '\\big';
  constructor(sizeSeq: string) {
    super();
    this.sizeSeq = '\\' + sizeSeq;
  }
  createLeftOf() {}
  numBlocks() {
    return 1 as const;
  }
  parser() {
    var self = this;
    return Parser.optWhitespace
      .then(Parser.regex(BIG_DELIM_RE))
      .then(function (delimTok) {
        var ch = BIG_DELIM_CHARS[delimTok];
        if (ch === undefined) return Parser.fail('not a \\big delimiter');
        var ctrlSeq =
          self.sizeSeq + (delimTok.length > 1 ? delimTok + ' ' : delimTok);
        var scale = BIG_DELIM_SCALES[self.sizeSeq.slice(1)];
        var inner =
          ch === ''
            ? h('span', { style: 'width:0' })
            : h('span', { style: 'font-size:' + scale + 'em' }, [
                h.text(ch)
              ]);
        return Parser.succeed(
          new MQSymbol(ctrlSeq, h('span', {}, [inner]), undefined, 'delimiter')
        );
      });
  }
}
LatexCmds.big = () => new BigDelim('big');
LatexCmds.Big = () => new BigDelim('Big');
LatexCmds.bigg = () => new BigDelim('bigg');
LatexCmds.Bigg = () => new BigDelim('Bigg');

// \[ \] \( \) display-math wrappers parse as bracket glyphs so pasted
// display math keeps its delimiters (registered under the escaped
// ctrlSeq — bare ( ) [ ] still go through the symbol fallback).
LatexCmds['\\['] = function () {
  return new VanillaSymbol('\\[', h.text('['), 'open display math');
};
LatexCmds['\\]'] = function () {
  return new VanillaSymbol('\\]', h.text(']'), 'close display math');
};
LatexCmds['\\('] = function () {
  return new VanillaSymbol('\\(', h.text('('), 'open inline math');
};
LatexCmds['\\)'] = function () {
  return new VanillaSymbol('\\)', h.text(')'), 'close inline math');
};

//======================================================================
//  Line breaks and layout atoms (\\ \cr \hline \smash \strut)
//======================================================================

// A bare \\ at any level is a hard line break — the matrix/displaylines
// cell-grid parsers consume \\ as a row delimiter before node parsing
// reaches it, so this only kicks in outside grids (e.g. pasting `x\\ y`).
LatexCmds['\\'] = function () {
  return new VanillaSymbol(
    '\\\\',
    h('br', {}, []) as unknown as HTMLElement,
    'line break'
  );
};

// \cr is the plain-TeX row separator — inside a grid it is cell content
// (the cellsParser only splits on \\), so it round-trips verbatim and
// renders as a line break.
LatexCmds.cr = function () {
  return new VanillaSymbol(
    '\\cr ',
    h('br', {}, []) as unknown as HTMLElement,
    'line break'
  );
};

// style switches (\displaystyle … \nolimits) — invisible atoms that
// serialize their command verbatim. \limits/\nolimits sit between an
// operator and its bounds; the bound then attaches to this zero-width
// atom, so `\sum\limits_{i}` renders like `\sum_{i}` and round-trips.
// NOTE: defined here (not advancedSymbols.ts): extraCommands.ts is in
// SOURCES_BASIC too, so the mathquill-basic bundle can use it.
// can use it too.
function bindStyleModifier(ctrlSeq: string, mathspeak: string) {
  return () =>
    new VanillaSymbol(
      ctrlSeq,
      h('span', { class: 'mq-style-modifier' }),
      mathspeak
    );
}

// Matrix rules — invisible in the grid, serialize verbatim.
LatexCmds.hline = bindStyleModifier('\\hline ', 'h line');
LatexCmds.hdashline = bindStyleModifier('\\hdashline ', 'h dash line');
LatexCmds.midrule = bindStyleModifier('\\midrule ', 'mid rule');
LatexCmds.toprule = bindStyleModifier('\\toprule ', 'top rule');
LatexCmds.bottomrule = bindStyleModifier('\\bottomrule ', 'bottom rule');
LatexCmds.cline = () =>
  new MathCommand(
    '\\cline',
    new DOMView(1, (blocks) =>
      h('span', { class: 'mq-invisible' }, [
        h.block('span', {}, blocks[0])
      ])
    )
  );
LatexCmds.cmidrule = () =>
  new MathCommand(
    '\\cmidrule',
    new DOMView(1, (blocks) =>
      h('span', { class: 'mq-invisible' }, [
        h.block('span', {}, blocks[0])
      ])
    )
  );

// \llap \rlap \clap \smash — overlap boxes; content renders inline.
function bindOverlapCmd(ctrlSeq: string, cls: string, optRegex?: string) {
  return () =>
    new (class extends MathCommand {
      optText = '';
      constructor() {
        super(
          ctrlSeq,
          new DOMView(1, (blocks) =>
            h('span', { class: 'mq-non-leaf ' + cls }, [
              h.block('span', {}, blocks[0])
            ])
          )
        );
      }
      // An overlap command with no following block degrades to a bare
      // \name leaf instead of failing the parse.
      parser() {
        var self = this;
        return (
          optRegex
            ? Parser.regex(new RegExp('^' + optRegex))
                .or(Parser.succeed(''))
                .then(function (opt: string) {
                  self.optText = opt;
                  return latexMathParser.block;
                })
            : latexMathParser.block
        )
          .map(function (b: MathBlock) {
            self.blocks = [b];
            b.adopt(self, 0, 0);
            return self;
          })
          .or(
            Parser.succeed(
              new VanillaSymbol(
                ctrlSeq + ' ',
                h.text(ctrlSeq),
                ctrlSeq.replace(/\\/g, '')
              ) as MQNode | Fragment
            )
          );
      }
      latexRecursive(ctx: LatexContext) {
        this.checkCursorContextOpen(ctx);
        ctx.uncleanedLatex += this.ctrlSeq + this.optText + '{';
        this.blocks![0].latexRecursive(ctx);
        ctx.uncleanedLatex += '}';
        this.checkCursorContextClose(ctx);
      }
    })();
}
LatexCmds.llap = bindOverlapCmd('\\llap', 'mq-llap');
LatexCmds.rlap = bindOverlapCmd('\\rlap', 'mq-rlap');
LatexCmds.clap = bindOverlapCmd('\\clap', 'mq-clap');
LatexCmds.smash = bindOverlapCmd('\\smash', 'mq-smash', '\\[(?:[tb])\\]');
LatexCmds.mathllap = bindOverlapCmd('\\mathllap', 'mq-llap');
LatexCmds.mathrlap = bindOverlapCmd('\\mathrlap', 'mq-rlap');
LatexCmds.mathclap = bindOverlapCmd('\\mathclap', 'mq-clap');
LatexCmds.mathstrut = bindStyleModifier('\\mathstrut ', 'math strut');
LatexCmds.strut = bindStyleModifier('\\strut ', 'strut');

//======================================================================
//  Misc large operators (\bigsqcap \varinjlim \varprojlim)
//======================================================================

LatexCmds.bigsqcap = LatexCmds.bigsqcapdot = () =>
  new SummationNotation('\\bigsqcap ', '&#10757;', 'square intersection');

LatexCmds.varinjlim = () =>
  new SummationNotation('\\varinjlim ', 'lim&#8594;', 'direct limit');
LatexCmds.varprojlim = () =>
  new SummationNotation('\\varprojlim ', 'lim&#8592;', 'inverse limit');

//======================================================================
//  Set operations (\cup \cap \union \intersect \bigcup \bigcap)
//======================================================================

// MATHCOMPILE: \cup/\cap render as ordinary binary operators until a
// script attaches — SupSub.contactWeld (commands.ts) then swaps in the
// big n-ary form, so `\cup_{i=1}^{n}` displays and serializes as
// `\bigcup_{i=1}^{n}`. The registrations moved out of advancedSymbols.ts
// (the cut sites are tagged there) because they need the classes below —
// which live here rather than commands.ts since only extraCommands uses
// them and every symbol they touch (BinaryOperator in math.ts,
// SummationNotation in commands.ts) is in SOURCES_BASIC.
class SetOperation extends BinaryOperator {
  constructor(
    ctrlSeq: string,
    htmlEntity: string,
    private makeBig: () => BigSetOperation,
    mathspeak?: string
  ) {
    super(ctrlSeq, h.entityText(htmlEntity), undefined, mathspeak);
  }
  bigVersion() {
    return this.makeBig();
  }
}

// The scripted form — a \sum-style n-ary operator whose over/under
// bounds serialize verbatim as `_{ }^{ }`.
class BigSetOperation extends SummationNotation {}

const bigUnionOp = () =>
  new BigSetOperation('\\bigcup ', '&#8899;', 'big union');
const bigIntersectionOp = () =>
  new BigSetOperation('\\bigcap ', '&#8898;', 'big intersection');

LatexCmds['∪'] =
  LatexCmds.cup =
  LatexCmds.union =
    () => new SetOperation('\\cup ', '&cup;', bigUnionOp, 'union');

LatexCmds['∩'] =
  LatexCmds.cap =
  LatexCmds.intersect =
  LatexCmds.intersection =
    () =>
      new SetOperation('\\cap ', '&cap;', bigIntersectionOp, 'intersection');

LatexCmds.bigcup = bigUnionOp;
LatexCmds.bigcap = bigIntersectionOp;

//======================================================================
//  Displaystyle \lim — bound under the operator (desmosinc/mathquill#252)
//======================================================================

// Up-arrow escape from the underscript: mirror of insLeftOfMeUnlessAtEnd
// (commands.ts) — lands right of the \lim atom unless it's at the very
// start of the field, then left.
function insRightOfMeUnlessAtEnd(this: MQNode, cursor: Cursor) {
  var cmd = this.parent;
  var ancestorCmd: MQNode | Anticursor | Cursor = cursor;
  do {
    if (ancestorCmd[L]) return cursor.insRightOf(cmd);
    ancestorCmd = ancestorCmd.parent.parent;
  } while (ancestorCmd !== cmd);
  cursor.insLeftOf(cmd);
  return undefined;
}

// `\lim` is a one-block command whose underscript renders below the
// operator (like \sum's .mq-from) instead of as a side subscript — so
// `lim` must come through autoCommands/the latex input, not
// autoOperatorNames. `limStartsWithArrow` pre-populates the bound with
// `\to` and lands the caret before it (parallel to sumStartsWithNEquals).
LatexCmds.lim = class DisplayLimit extends MathCommand {
  ctrlSeq = '\\lim';
  ariaLabel = 'limit';
  constructor() {
    super();

    var domView = new DOMView(1, (blocks) =>
      h('span', { class: 'mq-limit mq-non-leaf' }, [
        h('span', { class: 'mq-lim' }, [h.text('lim')]),
        h('span', { class: 'mq-approaches' }, [h.block('span', {}, blocks[0])])
      ])
    );

    MQSymbol.prototype.setCtrlSeqHtmlTextAndMathspeak.call(
      this,
      this.ctrlSeq,
      domView
    );
  }
  createLeftOf(cursor: Cursor) {
    super.createLeftOf(cursor);
    if (cursor.options.limStartsWithArrow) {
      const arrow = new To();
      arrow.createLeftOf(cursor);
      cursor.insLeftOf(arrow);
    }
  }
  latexRecursive(ctx: LatexContext) {
    this.checkCursorContextOpen(ctx);

    ctx.uncleanedLatex += this.ctrlSeq + '_{';
    let beforeLength = ctx.uncleanedLatex.length;
    this.getEnd(L).latexRecursive(ctx);
    let afterLength = ctx.uncleanedLatex.length;
    if (afterLength === beforeLength) {
      // nothing was written so we write a space
      ctx.uncleanedLatex += ' ';
    }
    ctx.uncleanedLatex += '}';
    this.checkCursorContextClose(ctx);
  }
  mathspeak() {
    let out = this.ariaLabel + ' as ' + this.getEnd(L).mathspeak();
    if (this[R]) out += ' of ';
    return out;
  }
  parser() {
    var string = Parser.string;
    var optWhitespace = Parser.optWhitespace;
    var succeed = Parser.succeed;
    var block = latexMathParser.block;

    var self = this,
      child = new MathBlock();
    var blocks = [child];
    self.blocks = blocks;
    child.adopt(self, 0, 0);

    return optWhitespace
      .then(string('_'))
      .then(function (_sub) {
        return block.then(function (block) {
          block.children().adopt(child, child.getEnd(R), 0);
          return succeed(self);
        });
      })
      .many()
      .result(self);
  }
  finalizeTree() {
    var underscript = this.getEnd(L);
    this.downInto = underscript;
    underscript.upOutOf = insRightOfMeUnlessAtEnd;
    underscript.ariaLabel = 'limit underscript';
  }
};

//======================================================================
//  Operator spacing (display-mode relation/punctuation conventions)
//======================================================================

// Typed ':' is a relation (f : X → Y) — render it with binary-operator
// spacing like = and → instead of a bare symbol.
LatexCmds[':'] = bindBinaryOperator(':', ':', ':', 'colon');

//======================================================================
//  \def — insertion alias for \text{def}
//======================================================================

// Typing `\def` expands to a real \text{def} TextBlock plus a trailing
// space — the marker the compiler reads for a function def (`f(x)`
// alone is f·x now), with the caret after the space ready for the
// signature — the same insertion-time expansion \derivative uses. A
// `\def` in pasted latex renders the same "def" text and serializes as
// \text{def}, so stored latex canonicalizes on the next save. This
// overrides the TeX-macro \def RawArgCommand — MathCompile has no
// macro facility.
class DefAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{def}\\ ');
  }
}
LatexCmds.def = () =>
  new DefAlias(
    '\\text{def}',
    h('span', { class: 'mq-text-mode' }, [h.text('def')]) as HTMLElement,
    'def',
    'def'
  );

//======================================================================
//  \solve / \dsolve / \pdesolve — insertion aliases for the
//  \text{…} solver statement markers
//======================================================================

// Each expands to its real \text{…} marker plus a trailing space — the
// statement prefix the compiler reads for equation solving (\text{solve}
// -> sp.solve/sp.solveset), ODEs (\text{dsolve} -> sp.dsolve), and PDEs
// (\text{pdesolve} -> sp.pdsolve) — the same insertion-time expansion
// \def uses. Pasted latex serializes as \text{…} on the next save.
class SolveAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{solve}\\ ');
  }
}
LatexCmds.solve = () =>
  new SolveAlias(
    '\\text{solve}',
    h('span', { class: 'mq-text-mode' }, [h.text('solve')]) as HTMLElement,
    'solve',
    'solve equations'
  );
class DSolveAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{dsolve}\\ ');
  }
}
LatexCmds.dsolve = () =>
  new DSolveAlias(
    '\\text{dsolve}',
    h('span', { class: 'mq-text-mode' }, [h.text('dsolve')]) as HTMLElement,
    'dsolve',
    'solve an ODE'
  );
class OdeAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{ode}\\ ');
  }
}
LatexCmds.ode = () =>
  new OdeAlias(
    '\\text{ode}',
    h('span', { class: 'mq-text-mode' }, [h.text('ode')]) as HTMLElement,
    'ode',
    'solve an ODE'
  );
class PDSolveAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{pdesolve}\\ ');
  }
}
LatexCmds.pdesolve = () =>
  new PDSolveAlias(
    '\\text{pdesolve}',
    h('span', { class: 'mq-text-mode' }, [h.text('pdesolve')]) as HTMLElement,
    'pdesolve',
    'solve a PDE'
  );
class PdeAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{pde}\\ ');
  }
}
LatexCmds.pde = () =>
  new PdeAlias(
    '\\text{pde}',
    h('span', { class: 'mq-text-mode' }, [h.text('pde')]) as HTMLElement,
    'pde',
    'solve a PDE'
  );

//======================================================================
//  \tr — insertion alias for \mathrm{tr}
//======================================================================

// Typing `\tr` expands to \mathrm{tr} — the word-op form the compiler
// reads for the matrix trace (`\mathrm{tr}(A)` -> `(A).trace()`); `\tr`
// isn't a real LaTeX command, so stored latex canonicalizes to
// \mathrm{tr} on the next save — the same insertion-time expansion
// \def and \derivative use. No trailing space: `\mathrm{tr}\ ` would
// put a space node between the name and the argument parens.
class TrAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\mathrm{tr}');
  }
}
LatexCmds.tr = () =>
  new TrAlias(
    '\\mathrm{tr}',
    h('span', { class: 'mq-roman' }, [h.text('tr')]) as HTMLElement,
    'tr',
    'tr'
  );

//======================================================================
//  \D — insertion alias for \text{D} (total derivative)
//======================================================================

// Typing `\D` expands to a \text{D} TextBlock — an upright "D" the
// compiler reads as the total-derivative operator (\frac{\D f}{\D x},
// \D_x f); a plain italic D stays an ordinary symbol. `\D` isn't a real
// LaTeX command, so pasted latex canonicalizes to \text{D} on the next
// save — the same insertion-time expansion \def and \tr use.
class TotalDAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{D}');
  }
}
LatexCmds.D = () =>
  new TotalDAlias(
    '\\text{D}',
    h('span', { class: 'mq-text-mode' }, [h.text('D')]) as HTMLElement,
    'D',
    'total derivative'
  );

//======================================================================
//  \gradient — insertion alias for \nabla
//======================================================================

// Typing `\gradient` expands to the \nabla sign the compiler lowers to
// a gradient (\nabla f) — a pasted `\gradient` renders the same ∇ glyph
// and serializes as \nabla.
class GradientAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\nabla ');
  }
}
LatexCmds.gradient = () =>
  new GradientAlias(
    '\\nabla ',
    h('span', {}, [h.entityText('&nabla;')]) as HTMLElement,
    '∇',
    'gradient'
  );

// Override TeX's macro assignment with the worksheet assumption marker.
class LetAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{let}\\ ');
  }
}
LatexCmds.let = () =>
  new LetAlias(
    '\\text{let}',
    h('span', { class: 'mq-text-mode' }, [h.text('let')]) as HTMLElement,
    'let',
    'let'
  );

//======================================================================
//  \plot — insertion alias for \text{plot}
//======================================================================

// Typing `\plot` expands to a real \text{plot} TextBlock plus a trailing
// space — the statement marker the compiler reads as a plot request,
// with the caret after the space ready for the expression — the same
// insertion-time expansion \def uses. A `\plot` in pasted latex renders
// the same "plot" text and serializes as \text{plot}, so stored latex
// canonicalizes on the next save.
class PlotAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{plot}\\ ');
  }
}
class ResolutionAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{ resolution }');
  }
}
LatexCmds.resolution = () =>
  new ResolutionAlias(
    '\\text{ resolution }',
    h('span', { class: 'mq-text-mode' }, [h.text('resolution')]) as HTMLElement,
    'resolution',
    'resolution'
  );

LatexCmds.plot = () =>
  new PlotAlias(
    '\\text{plot}',
    h('span', { class: 'mq-text-mode' }, [h.text('plot')]) as HTMLElement,
    'plot',
    'plot'
  );

//======================================================================
//  \for — insertion alias for \text{for}
//======================================================================

// Typing `\for` (or `for` under autoCommands) expands to a real
// \text{for} TextBlock plus a trailing space — the marker the compiler
// reads as the comprehension/domain keyword (\text{plot} f \text{for}
// x ∈ (a,b)) — with the caret after the space ready for the
// condition — the same insertion-time expansion \def and \plot use. A
// `\for` in pasted latex renders the same "for" text and serializes as
// \text{for}, so stored latex canonicalizes on the next save.
class ForAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\text{ for }');
  }
}
LatexCmds.for = () =>
  new ForAlias(
    '\\text{for}',
    h('span', { class: 'mq-text-mode' }, [h.text('for')]) as HTMLElement,
    'for',
    'for'
  );

//======================================================================
//  Set-builder separators — where → \mid, st → upright s.t.
//======================================================================

// The help topic inserts a complete editable template, with the caret
// before the separator so typing fills the element first.
class SetBuilderAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\left\\{\\mid\\right\\}');
    var bracket = cursor[L];
    if (bracket instanceof Bracket)
      cursor.insAtLeftEnd(bracket.getEnd(L) as MathBlock);
  }
}
LatexCmds.setbuilder = () =>
  new SetBuilderAlias(
    '\\left\\{\\mid\\right\\}',
    h('span', {}, [h.text('{∣}')]) as HTMLElement,
    '{|}',
    'set builder'
  );

LatexCmds.where = LatexCmds.mid;
class SuchThatAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\operatorname{s.t.}');
  }
}
LatexCmds.st = () =>
  new SuchThatAlias(
    '\\operatorname{s.t.}',
    h('span', { class: 'mq-operatorname mq-roman mq-font' }, [h.text('s.t.')]) as HTMLElement,
    's.t.',
    'such that'
  );

//======================================================================
//  \dotproduct — insertion alias for \bullet
//======================================================================

// Typing `\dotproduct` expands to the \bullet sign the compiler reads
// as the dot product (`u \bullet v` -> u·v); a pasted `\dotproduct`
// renders the same • glyph and serializes as \bullet — the same
// insertion-time expansion \gradient uses.
class DotProductAlias extends MQSymbol {
  createLeftOf(cursor: Cursor) {
    cursor.parent.writeLatex(cursor, '\\bullet ');
  }
}
LatexCmds.dotproduct = () =>
  new DotProductAlias(
    '\\bullet ',
    h('span', { class: 'mq-binary-operator' }, [
      h.entityText('&bull;')
    ]) as HTMLElement,
    '•',
    'dot product'
  );

//======================================================================
//  Matrix word-op aliases — \rank, \eigenvals, \eigenvects, \inverse,
//  \transpose, \norm, \rref, \charpoly, \nullspace, \columnspace,
//  \diagonalize, \adjugate
//======================================================================

// Each expands to its `\mathrm{<word>}` form — the word-op spelling the
// compiler reads for the matrix method (`\mathrm{rank} A` /
// `\mathrm{rank}(A)` -> `(A).rank()`), the same insertion-time
// expansion \tr uses. None is a real LaTeX command, so stored latex
// canonicalizes to \mathrm{…} on the next save. No trailing space (see
// \tr): it would put a space node between the name and the parens —
// except \norm, whose operand is usually a bare name where
// `\mathrm{norm}A` would render "normA" as one word.
function mathrmWordAlias(name: string, speak: string, space = false) {
  return class extends MQSymbol {
    createLeftOf(cursor: Cursor) {
      cursor.parent.writeLatex(
        cursor,
        '\\mathrm{' + name + '}' + (space ? '\\ ' : '')
      );
    }
    constructor() {
      super(
        '\\mathrm{' + name + '}',
        h('span', { class: 'mq-roman' }, [h.text(name)]) as HTMLElement,
        name,
        speak
      );
    }
  };
}
LatexCmds.rank = mathrmWordAlias('rank', 'rank');
LatexCmds.eigenvals = mathrmWordAlias('eigenvals', 'eigenvalues');
LatexCmds.eigenvects = mathrmWordAlias('eigenvects', 'eigenvectors');
LatexCmds.inverse = mathrmWordAlias('inverse', 'inverse');
LatexCmds.transpose = mathrmWordAlias('transpose', 'transpose');
LatexCmds.norm = mathrmWordAlias('norm', 'norm', true);
LatexCmds.rref = mathrmWordAlias('rref', 'reduced row echelon form');
LatexCmds.charpoly = mathrmWordAlias('charpoly', 'characteristic polynomial');
LatexCmds.nullspace = mathrmWordAlias('nullspace', 'null space');
LatexCmds.columnspace = mathrmWordAlias('columnspace', 'column space');
LatexCmds.diagonalize = mathrmWordAlias('diagonalize', 'diagonalize');
LatexCmds.adjugate = mathrmWordAlias('adjugate', 'adjugate');
