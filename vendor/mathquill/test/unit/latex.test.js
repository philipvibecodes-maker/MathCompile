suite('latex', function () {
  const $ = window.test_only_jquery;
  function assertParsesLatex(str, latex) {
    if (arguments.length < 2) latex = str;

    var result = latexMathParser
      .parse(str)
      .postOrder(function (node) {
        node.finalizeTree(Options.prototype);
      })
      .join('latex');
    assert.equal(
      result,
      latex,
      "parsing '" + str + "', got '" + result + "', expected '" + latex + "'"
    );
  }

  test('empty LaTeX', function () {
    assertParsesLatex('');
    assertParsesLatex(' ', '');
    assertParsesLatex('{}', '');
    assertParsesLatex('   {}{} {{{}}  }', '');
  });

  test('variables', function () {
    assertParsesLatex('xyz');
  });

  test('variables that can be mathbb', function () {
    assertParsesLatex('PNZQRCH');
  });

  test('can parse mathbb symbols', function () {
    assertParsesLatex(
      '\\P\\N\\Z\\Q\\R\\C\\H',
      '\\mathbb{P}\\mathbb{N}\\mathbb{Z}\\mathbb{Q}\\mathbb{R}\\mathbb{C}\\mathbb{H}'
    );
    assertParsesLatex(
      '\\mathbb{P}\\mathbb{N}\\mathbb{Z}\\mathbb{Q}\\mathbb{R}\\mathbb{C}\\mathbb{H}'
    );
  });

  test('can parse mathbb error case', function () {
    assert.throws(function () {
      assertParsesLatex('\\mathbb + 2');
    });
  });

  test('simple exponent', function () {
    assertParsesLatex('x^{n}');
  });

  test('block exponent', function () {
    assertParsesLatex('x^{n}', 'x^{n}');
    assertParsesLatex('x^{nm}');
    assertParsesLatex('x^{}', 'x^{ }');
  });

  test('nested exponents', function () {
    assertParsesLatex('x^{n^{m}}');
  });

  test('exponents with spaces', function () {
    assertParsesLatex('x^ 2', 'x^{2}');

    assertParsesLatex('x ^2', 'x^{2}');
  });

  test('inner groups', function () {
    assertParsesLatex('a{bc}d', 'abcd');
    assertParsesLatex('{bc}d', 'bcd');
    assertParsesLatex('a{bc}', 'abc');
    assertParsesLatex('{bc}', 'bc');

    assertParsesLatex('x^{a{bc}d}', 'x^{abcd}');
    assertParsesLatex('x^{a{bc}}', 'x^{abc}');
    assertParsesLatex('x^{{bc}}', 'x^{bc}');
    assertParsesLatex('x^{{bc}d}', 'x^{bcd}');

    assertParsesLatex('{asdf{asdf{asdf}asdf}asdf}', 'asdfasdfasdfasdfasdf');
  });

  test('commands without braces', function () {
    assertParsesLatex('\\frac12', '\\frac{1}{2}');
    assertParsesLatex('\\frac1a', '\\frac{1}{a}');
    assertParsesLatex('\\frac ab', '\\frac{a}{b}');

    assertParsesLatex('\\frac a b', '\\frac{a}{b}');
    assertParsesLatex(' \\frac a b ', '\\frac{a}{b}');
    assertParsesLatex('\\frac{1} 2', '\\frac{1}{2}');
    assertParsesLatex('\\frac{ 1 } 2', '\\frac{1}{2}');

    assert.throws(function () {
      latexMathParser.parse('\\frac');
    });
  });

  test('whitespace', function () {
    assertParsesLatex('  a + b ', 'a+b');
    assertParsesLatex('       ', '');
    assertParsesLatex('', '');
  });

  test('parens', function () {
    var tree = latexMathParser.parse('\\left(123\\right)');

    assert.ok(tree.ends[L] instanceof Bracket);
    var contents = tree.ends[L].ends[L].join('latex');
    assert.equal(contents, '123');
    assert.equal(tree.join('latex'), '\\left(123\\right)');
  });

  test('\\langle/\\rangle (issue #508)', function () {
    var tree = latexMathParser.parse('\\left\\langle 123\\right\\rangle)');

    assert.ok(tree.ends[L] instanceof Bracket);
    var contents = tree.ends[L].ends[L].join('latex');
    assert.equal(contents, '123');
    assert.equal(tree.join('latex'), '\\left\\langle 123\\right\\rangle )');
  });

  test('\\langle/\\rangle (without whitespace)', function () {
    var tree = latexMathParser.parse('\\left\\langle123\\right\\rangle)');

    assert.ok(tree.ends[L] instanceof Bracket);
    var contents = tree.ends[L].ends[L].join('latex');
    assert.equal(contents, '123');
    assert.equal(tree.join('latex'), '\\left\\langle 123\\right\\rangle )');
  });

  test('\\lVert/\\rVert', function () {
    var tree = latexMathParser.parse('\\left\\lVert 123\\right\\rVert)');

    assert.ok(tree.ends[L] instanceof Bracket);
    var contents = tree.ends[L].ends[L].join('latex');
    assert.equal(contents, '123');
    assert.equal(tree.join('latex'), '\\left\\lVert 123\\right\\rVert )');
  });

  test('\\lVert/\\rVert (without whitespace)', function () {
    var tree = latexMathParser.parse('\\left\\lVert123\\right\\rVert)');

    assert.ok(tree.ends[L] instanceof Bracket);
    var contents = tree.ends[L].ends[L].join('latex');
    assert.equal(contents, '123');
    assert.equal(tree.join('latex'), '\\left\\lVert 123\\right\\rVert )');
  });

  test('\\langler should not parse', function () {
    assert.throws(function () {
      latexMathParser.parse('\\left\\langler123\\right\\rangler');
    });
  });

  test('\\lVerte should not parse', function () {
    assert.throws(function () {
      latexMathParser.parse('\\left\\lVerte123\\right\\rVerte');
    });
  });

  test('invisible \\left./\\right. null delimiters (evaluation bars)', function () {
    assertParsesLatex('\\left.x\\right|', '\\left.x\\right|');
    assertParsesLatex('\\left|x\\right.', '\\left|x\\right.');
    assertParsesLatex('\\left.x\\right.', '\\left.x\\right.');
    assertParsesLatex(
      '\\left.\\frac{a}{b}\\right|_{x=1}',
      '\\left.\\frac{a}{b}\\right|_{x=1}'
    );
    assertParsesLatex('\\left\\|x\\right\\|', '\\left\\|x\\right\\|');
    assertParsesLatex('\\left\\|x\\right.', '\\left\\|x\\right.');

    var tree = latexMathParser.parse('\\left.x\\right|');
    var brack = tree.ends[L];
    assert.ok(brack instanceof Bracket);
    assert.equal(brack.sides[L].ch, '.');
    assert.equal(brack.sides[R].ch, '|');
  });

  test('parens with whitespace', function () {
    assertParsesLatex('\\left ( 123 \\right ) ', '\\left(123\\right)');
  });

  test('escaped whitespace', function () {
    assertParsesLatex('\\ ', '\\ ');
    assertParsesLatex('\\      ', '\\ ');
    assertParsesLatex('  \\   \\\t\t\t\\   \\\n\n\n', '\\ \\ \\ \\ ');
    assertParsesLatex('\\space\\   \\   space  ', '\\ \\ \\ space');
  });

  test('spacing commands \\, \\; \\: \\!', function () {
    assertParsesLatex('\\,', '\\, ');
    assertParsesLatex('\\;', '\\; ');
    assertParsesLatex('\\:', '\\: ');
    assertParsesLatex('\\!', '\\! ');
    assertParsesLatex('\\int_{a}^{b}x\\,dx', '\\int _{a}^{b}x\\, dx');
    assertParsesLatex(
      'x\\,dx x\\;dy x\\:dz x\\!dw',
      'x\\, dxx\\; dyx\\: dzx\\! dw'
    );
    // bare punctuation is unaffected
    assertParsesLatex('a,b;c:d!e', 'a,b;c:d!e');
  });

  test('escaped delimiters and specials \\{ \\} \\_ \\# \\|', function () {
    assertParsesLatex('\\{', '\\{ ');
    assertParsesLatex('\\{x\\}', '\\{ x\\} ');
    assertParsesLatex('\\{x,y\\}', '\\{ x,y\\} ');
    assertParsesLatex(
      '\\{x\\in\\mathbb{R}\\}',
      '\\{ x\\in \\mathbb{R}\\} '
    );
    assertParsesLatex('a\\_b', 'a\\_b');
    assertParsesLatex('x\\#y', 'x\\#y');
    assertParsesLatex('\\|x\\|', '\\| x\\| ');
    // bare characters are unaffected
    assertParsesLatex('x|y', 'x|y');
    assertParsesLatex('a#b', 'a#b');
  });

  test('standalone \\langle \\rangle \\lVert \\rVert', function () {
    assertParsesLatex('\\langle x\\rangle', '\\langle x\\rangle ');
    assertParsesLatex('\\langle a,b\\rangle', '\\langle a,b\\rangle ');
    assertParsesLatex('\\lVert x\\rVert', '\\lVert x\\rVert ');
  });

  test('\\not + relation produces the negated relation', function () {
    assertParsesLatex('x\\not\\in A', 'x\\notin A');
    assertParsesLatex('x\\notin A', 'x\\notin A');
    assertParsesLatex('a\\not=b', 'a\\ne b');
    assertParsesLatex('A\\not\\subset B', 'A\\not\\subset B');
    assertParsesLatex('A\\not\\subseteq B', 'A\\not\\subseteq B');
    assertParsesLatex('a\\not<b', 'a\\nless b');
    assertParsesLatex('a\\not>b', 'a\\ngtr b');
    assertParsesLatex('a\\not\\approx b', 'a\\not\\approx b');
    assertParsesLatex('a\\not\\equiv b', 'a\\not\\equiv b');
    // unknown followers keep a standalone \not that round-trips
    assertParsesLatex('\\not\\oplus', '\\not \\oplus ');
  });

  test('font and accent commands round-trip', function () {
    assertParsesLatex('\\mathcal{F}', '\\mathcal{F}');
    assertParsesLatex('\\mathscr{F}', '\\mathscr{F}');
    assertParsesLatex('\\mathfrak{g}', '\\mathfrak{g}');
    assertParsesLatex('\\bold{x}', '\\mathbf{x}');
    assertParsesLatex('\\ddot{x}', '\\ddot{x}');
    assertParsesLatex('\\dddot{x}', '\\dddot{x}');
    assertParsesLatex('\\ring{x}', '\\ring{x}');
    assertParsesLatex('\\mathring{x}', '\\mathring{x}');
    assertParsesLatex('\\Bbb{R}', '\\mathbb{R}');
    assertParsesLatex('\\mathds{R}', '\\mathbb{R}');
  });

  test('fraction variants and binomials canonicalize', function () {
    assertParsesLatex('\\tfrac{1}{2}', '\\frac{1}{2}');
    assertParsesLatex('\\dfrac{1}{2}', '\\frac{1}{2}');
    assertParsesLatex('\\dbinom{n}{k}', '\\binom{n}{k}');
    assertParsesLatex('\\tbinom{n}{k}', '\\binom{n}{k}');
  });

  test('mod, boxed, overset, style commands', function () {
    assertParsesLatex('x\\pmod{m}', 'x\\pmod{m}');
    assertParsesLatex('a\\bmod b', 'a\\bmod b');
    assertParsesLatex('\\boxed{x=1}', '\\boxed{x=1}');
    assertParsesLatex('\\overset{?}{=}', '\\overset{?}{=}');
    assertParsesLatex('\\underset{x}{\\max}', '\\underset{x}{\\max }');
    assertParsesLatex(
      '\\displaystyle\\sum_{i=0}^{n}x',
      '\\displaystyle \\sum _{i=0}^{n}x'
    );
    assertParsesLatex(
      '\\sum\\limits_{i=0}^{n}x',
      '\\sum \\limits _{i=0}^{n}x'
    );
    assertParsesLatex(
      '\\sum\\nolimits_{i=0}^{n}x',
      '\\sum \\nolimits _{i=0}^{n}x'
    );
    assertParsesLatex(
      '\\left(\\sum\\limits_{i=0}^{n}\\right)',
      '\\left(\\sum \\limits _{i=0}^{n}\\right)'
    );
    assertParsesLatex('\\oiint', '\\oiint ');
    assertParsesLatex('\\oiiint', '\\oiiint ');
    assertParsesLatex('\\lnot p', '\\neg p');
  });

  test('\\big-sized delimiters and \\middle', function () {
    assertParsesLatex('\\bigl(x\\bigr)', '\\bigl(x\\bigr)');
    assertParsesLatex(
      '\\Bigl[\\frac{1}{2}\\Bigr]',
      '\\Bigl[\\frac{1}{2}\\Bigr]'
    );
    assertParsesLatex('\\big|x\\big|', '\\big|x\\big|');
    assertParsesLatex('\\bigl.', '\\bigl.');
    assertParsesLatex(
      '\\left(x\\middle|y\\right)',
      '\\left(x\\middle|y\\right)'
    );
    // letter-name delimiters keep a separating space so the emitted
    // text re-parses (\langlex would glue into an unknown command)
    assertParsesLatex(
      '\\big\\langle a,b\\big\\rangle',
      '\\big\\langle a,b\\big\\rangle '
    );
  });

  test('\\mathbb accepts any capital or digit', function () {
    assertParsesLatex('\\mathbb{R}', '\\mathbb{R}');
    assertParsesLatex('\\mathbb{F}', '\\mathbb{F}');
    assertParsesLatex('\\mathbb{A}', '\\mathbb{A}');
    assertParsesLatex('\\mathbb{1}', '\\mathbb{1}');
    assertParsesLatex('\\mathds{F}', '\\mathbb{F}');
  });

  test('named spacing, hspace, phantom, invisible wrappers', function () {
    assertParsesLatex('x\\thinspace y', 'x\\, y');
    assertParsesLatex('x\\enspace y', 'x\\enspace y');
    assertParsesLatex('x\\negthickspace y', 'x\\negthickspace y');
    assertParsesLatex('a\\hspace{1em}b', 'a\\hspace{1em}b');
    assertParsesLatex('a\\mspace{5mu}b', 'a\\mspace{5mu}b');
    assertParsesLatex('x\\phantom{y}z', 'x\\phantom{y}z');
    assertParsesLatex('\\vphantom{x}', '\\vphantom{x}');
    assertParsesLatex('x\\mathrel{=}y', 'x\\mathrel{=}y');
    assertParsesLatex('\\mathnormal{x}', '\\mathnormal{x}');
    assertParsesLatex('x\\tag{1}', 'x\\tag{1}');
    assertParsesLatex('x\\notag', 'x\\notag ');
  });

  test('under/overbrace, xarrows, cancel, accents', function () {
    assertParsesLatex(
      '\\underbrace{x+y}_{n}',
      '\\underbrace{x+y}_{n}'
    );
    assertParsesLatex(
      '\\overbrace{x+y}^{n}',
      '\\overbrace{x+y}^{n}'
    );
    assertParsesLatex('\\widehat{xy}', '\\hat{xy}');
    assertParsesLatex('\\widetilde{xy}', '\\widetilde{xy}');
    assertParsesLatex('\\xrightarrow{a}', '\\xrightarrow{a}');
    assertParsesLatex('\\xmapsto{a}', '\\xmapsto{a}');
    assertParsesLatex('\\cancel{x}', '\\cancel{x}');
    assertParsesLatex('\\bcancel{x}', '\\bcancel{x}');
    assertParsesLatex('\\v{s}', '\\v{s}');
    assertParsesLatex('\\r{a}', '\\r{a}');
    assertParsesLatex('\\c{c}', '\\c{c}');
    assertParsesLatex('\\d{u}', '\\d{u}');
  });

  test('grid environments: gathered, aligned, substack, line break', function () {
    assertParsesLatex(
      '\\begin{gathered}a\\\\b\\end{gathered}',
      '\\begin{gathered}a\\\\ b\\end{gathered}'
    );
    assertParsesLatex(
      '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}',
      '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}'
    );
    assertParsesLatex(
      '\\substack{i=1\\\\j=2}',
      '\\substack{i=1\\\\ j=2}'
    );
    // bare \\ outside a grid parses as a line break and re-parses
    assertParsesLatex('x\\\\y', 'x\\\\y');
  });

  test('named environments canonicalize to gathered/aligned', function () {
    assertParsesLatex(
      '\\begin{align}a&=b\\\\c&=d\\end{align}',
      '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}'
    );
    assertParsesLatex(
      '\\begin{align*}a&=b\\end{align*}',
      '\\begin{aligned}a&=b\\end{aligned}'
    );
    assertParsesLatex(
      '\\begin{equation}x=1\\end{equation}',
      '\\begin{gathered}x=1\\end{gathered}'
    );
    assertParsesLatex(
      '\\begin{smallmatrix}a\\end{smallmatrix}',
      '\\begin{smallmatrix}a\\end{smallmatrix}'
    );
    assertParsesLatex(
      '\\begin{array}{cc}a&b\\\\c&d\\end{array}',
      '\\begin{array}{cc}a&b\\\\c&d\\end{array}'
    );
  });

  test('escaped accents, bra-ket, display wrappers, rules', function () {
    assertParsesLatex("\\'e", "'e");
    assertParsesLatex('\\~n', '\\~{n}');
    assertParsesLatex('\\^o', '\\^{o}');
    assertParsesLatex('\\.{i}', '\\.{i}');
    // a trailing escaped accent without a block stays a bare mark
    assertParsesLatex("f\\'", "f'");
    assertParsesLatex('\\bra{x}', '\\bra{x}');
    assertParsesLatex('\\ket{x}', '\\ket{x}');
    assertParsesLatex('\\braket{x|y}', '\\braket{x|y}');
    assertParsesLatex('\\ketbra{x}{y}', '\\ketbra{x}{y}');
    assertParsesLatex('\\[x\\]', '\\[x\\]');
    assertParsesLatex('\\(x\\)', '\\(x\\)');
    assertParsesLatex('\\hline', '\\hline ');
    assertParsesLatex('\\cline{1-2}', '\\cline{1-2}');
    assertParsesLatex('\\iiint', '\\iiint ');
    assertParsesLatex('\\varinjlim', '\\varinjlim _{ }^{ }');
    assertParsesLatex('\\boldsymbol{x}', '\\boldsymbol{x}');
    assertParsesLatex('\\pmb{x}', '\\pmb{x}');
    assertParsesLatex('\\llap{x}', '\\llap{x}');
    assertParsesLatex('\\smash{x}', '\\smash{x}');
    assertParsesLatex('\\fbox{x}', '\\fbox{x}');
    assertParsesLatex('\\framebox{x}', '\\framebox{x}');
    assertParsesLatex('\\nicefrac{1}{2}', '\\frac{1}{2}');
    assertParsesLatex('\\underleftarrow{x}', '\\underleftarrow{x}');
    assertParsesLatex('\\underrightarrow{x}', '\\underrightarrow{x}');
    assertParsesLatex('\\overleftharpoon{x}', '\\overleftharpoon{x}');
    // bare brackets are unaffected by the \[ wrapper registration
    assertParsesLatex('x[y]', 'x[y]');
    assertParsesLatex('(x)', '(x)');
  });

  test('more relations and symbols parse', function () {
    assertParsesLatex('x\\subsetneq y', 'x\\subsetneq y');
    assertParsesLatex('x\\subsetneqq y', 'x\\subsetneqq y');
    assertParsesLatex('x\\lesssim y', 'x\\lesssim y');
    assertParsesLatex('x\\precsim y', 'x\\precsim y');
    assertParsesLatex('x\\approxeq y', 'x\\approxeq y');
    assertParsesLatex('x\\doteqdot y', 'x\\doteqdot y');
    assertParsesLatex('x\\eqcirc y', 'x\\eqcirc y');
    assertParsesLatex('x\\triangleq y', 'x\\triangleq y');
    assertParsesLatex('x\\vDash y', 'x\\vDash y');
    assertParsesLatex('x\\Vvdash y', 'x\\Vvdash y');
    assertParsesLatex('x\\coloneqq y', 'x\\coloneqq y');
    assertParsesLatex('x\\complement', 'x\\complement ');
    assertParsesLatex('\\sphericalangle', '\\sphericalangle ');
    assertParsesLatex('\\imath', '\\imath ');
    assertParsesLatex('\\beth', '\\beth ');
    assertParsesLatex('\\Finv', '\\Finv ');
    assertParsesLatex('\\backepsilon x', '\\backepsilon x');
    assertParsesLatex('\\LaTeX', '\\LaTeX ');
    assertParsesLatex('\\S', '\\S ');
    assertParsesLatex('\\yen', '\\yen ');
    assertParsesLatex('\\euro', '\\euro ');
    assertParsesLatex('a\\not\\sim b', 'a\\nsim b');
  });

  test('infix ops, macro defs, genfrac: honest verbatim output', function () {
    assertParsesLatex('a\\over b', 'a\\over b');
    assertParsesLatex('a\\choose b', 'a\\choose b');
    assertParsesLatex('a\\atop b', 'a\\atop b');
    assertParsesLatex('\\newcommand{\\foo}{x}', '\\newcommand{\\foo}{x}');
    assertParsesLatex(
      '\\renewcommand{\\foo}[1]{#1x}',
      '\\renewcommand{\\foo}[1]{#1x}'
    );
    assertParsesLatex(
      '\\providecommand{\\bar}{z}',
      '\\providecommand{\\bar}{z}'
    );
    // MATHCOMPILE: \def is the app's insertion alias for \text{def},
    // not upstream's TeX-macro RawArgCommand — \def\foo{bar} parses as
    // a "def" text block followed by \foo and bar.
    assertParsesLatex('\\def\\foo{bar}', '\\text{def}\\foo bar');
    // MATHCOMPILE: \tr is the app's insertion alias for \mathrm{tr} —
    // stored latex canonicalizes to \mathrm{tr}.
    assertParsesLatex('\\tr(A)', '\\mathrm{tr}(A)');
    assertParsesLatex(
      '\\DeclareMathOperator{\\Tr}{Tr}',
      '\\DeclareMathOperator{\\Tr}{Tr}'
    );
    assertParsesLatex('\\genfrac(){}{}{x}{y}', '\\genfrac(){}{}{x}{y}');
    assertParsesLatex(
      '\\genfrac(]{0pt}{0}{x}{y}',
      '\\genfrac(]{0pt}{0}{x}{y}'
    );
    assertParsesLatex('\\t{oo}', '\\t{oo}');
    assertParsesLatex(
      '\\textsuperscript{th}',
      '\\textsuperscript{th}'
    );
    assertParsesLatex(
      '\\textsubscript{2}',
      '\\textsubscript{2}'
    );
  });

  test('refs, text-cmds, boxes, links round-trip', function () {
    assertParsesLatex('\\ref{1}', '\\ref{1}');
    assertParsesLatex('\\eqref{1}', '\\eqref{1}');
    assertParsesLatex('\\label{sec:a}', '\\label{sec:a}');
    assertParsesLatex('\\cite[see]{key}', '\\cite[see]{key}');
    assertParsesLatex('\\url{http://x_y}', '\\url{http://x_y}');
    assertParsesLatex('\\intertext{and}', '\\intertext{and}');
    assertParsesLatex('\\vspace{1em}', '\\vspace{1em}');
    assertParsesLatex('\\colorbox{red}{x}', '\\colorbox{red}{x}');
    assertParsesLatex(
      '\\fcolorbox{blue}{yellow}{x}',
      '\\fcolorbox{blue}{yellow}{x}'
    );
    assertParsesLatex('\\href{http://a_b}{x}', '\\href{http://a_b}{x}');
  });

  test('xarrows with optional under-label, word accents, ligo/dash', function () {
    assertParsesLatex('\\xrightarrow{a}', '\\xrightarrow{a}');
    assertParsesLatex('\\xrightarrow[u]{o}', '\\xrightarrow[u]{o}');
    assertParsesLatex('\\xLeftarrow{a}', '\\xLeftarrow{a}');
    assertParsesLatex('\\xLeftrightarrow{a}', '\\xLeftrightarrow{a}');
    assertParsesLatex('\\xhookrightarrow{a}', '\\xhookrightarrow{a}');
    assertParsesLatex('\\xtwoheadrightarrow{a}', '\\xtwoheadrightarrow{a}');
    assertParsesLatex('\\check{a}', '\\check{a}');
    assertParsesLatex('\\breve{a}', '\\breve{a}');
    assertParsesLatex('\\acute{a}', '\\acute{a}');
    assertParsesLatex('\\grave{a}', '\\grave{a}');
    assertParsesLatex('\\ddddot{a}', '\\ddddot{a}');
    assertParsesLatex('\\mathclap{x}', '\\mathclap{x}');
    assertParsesLatex('\\underbracket{x}', '\\underbracket{x}');
    assertParsesLatex('\\overparen{x}', '\\overparen{x}');
    assertParsesLatex('\\AA', '\\AA ');
    assertParsesLatex('\\Bumpeq', '\\Bumpeq ');
    assertParsesLatex('\\bumpeq', '\\bumpeq ');
    assertParsesLatex('\\ae', '\\ae ');
    assertParsesLatex('\\ss', '\\ss ');
    assertParsesLatex('\\i', '\\i ');
    assertParsesLatex('\\lll', '\\lll ');
    assertParsesLatex('\\gggtr', '\\ggg ');
    assertParsesLatex('\\subseteqq', '\\subseteqq ');
    assertParsesLatex('\\eqsim', '\\eqsim ');
    assertParsesLatex('\\intercal', '\\intercal ');
    assertParsesLatex('\\dotsc', '\\dotsc ');
    assertParsesLatex('\\iddots', '\\iddots ');
    assertParsesLatex('\\hslash', '\\hslash ');
    assertParsesLatex('\\Bbbk', '\\Bbbk ');
    assertParsesLatex('\\bigstar', '\\bigstar ');
    assertParsesLatex('\\maltese', '\\maltese ');
    assertParsesLatex('\\glqq', '\\glqq ');
    assertParsesLatex('\\textemdash', '\\textemdash ');
    // an overlap command with no following block stays a bare leaf
    assertParsesLatex('\\mathclap', '\\mathclap ');
    assertParsesLatex('x\\smash', 'x\\smash ');
  });

  test('\\operatorname keeps its braces (and the star)', function () {
    assertParsesLatex('\\operatorname{tr}(A)', '\\operatorname{tr}(A)');
    assertParsesLatex('\\operatorname{foo}(x)', '\\operatorname{foo}(x)');
    assertParsesLatex(
      '\\operatorname*{argmin}_{x}',
      '\\operatorname*{argmin}_{x}'
    );
    assertParsesLatex('\\operatorname{ans}', '\\operatorname{ans}');
  });

  test('\\text', function () {
    assertParsesLatex('\\text { lol! } ', '\\text{ lol! }');
    assertParsesLatex(
      '\\text{apples} \\ne \\text{oranges}',
      '\\text{apples}\\ne \\text{oranges}'
    );
    assertParsesLatex('\\text{}', '');
  });

  test('\\textcolor', function () {
    assertParsesLatex('\\textcolor{blue}{8}', '\\textcolor{blue}{8}');
  });

  test('\\class', function () {
    assertParsesLatex('\\class{name}{8}', '\\class{name}{8}');
    assertParsesLatex('\\class{name}{8-4}', '\\class{name}{8-4}');
  });

  test('not real LaTex commands, but valid symbols', function () {
    assertParsesLatex('\\parallelogram ');
    assertParsesLatex('\\circledot ', '\\odot ');
    assertParsesLatex('\\degree ');
    assertParsesLatex('\\square ');
  });

  suite('public API', function () {
    var mq;
    setup(function () {
      mq = MQ.MathField($('<span></span>').appendTo('#mock')[0]);
    });

    suite('.latex(...)', function () {
      function assertParsesLatex(str, latex) {
        if (arguments.length < 2) latex = str;
        mq.latex(str);
        assert.equal(mq.latex(), latex);
      }

      test('basic rendering', function () {
        assertParsesLatex(
          'x = \\frac{ -b \\pm \\sqrt{ b^2 - 4ac } }{ 2a }',
          'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}'
        );
      });

      test('re-rendering', function () {
        assertParsesLatex('a x^2 + b x + c = 0', 'ax^{2}+bx+c=0');
        assertParsesLatex(
          'x = \\frac{ -b \\pm \\sqrt{ b^2 - 4ac } }{ 2a }',
          'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}'
        );
      });

      test('empty LaTeX', function () {
        assertParsesLatex('');
        assertParsesLatex(' ', '');
        assertParsesLatex('{}', '');
        assertParsesLatex('   {}{} {{{}}  }', '');
      });

      test('coerces to a string', function () {
        assertParsesLatex(undefined, 'undefined');
        assertParsesLatex(null, 'null');
        assertParsesLatex(0, '0');
        assertParsesLatex(Infinity, 'Infinity');
        assertParsesLatex(NaN, 'NaN');
        assertParsesLatex(true, 'true');
        assertParsesLatex(false, 'false');
        assertParsesLatex({}, '[objectObject]'); // lol, the space gets ignored
        assertParsesLatex(
          {
            toString: function () {
              return 'thing';
            }
          },
          'thing'
        );
      });
    });

    suite('.write(...)', function () {
      test('empty LaTeX', function () {
        function assertParsesLatex(str, latex) {
          if (arguments.length < 2) latex = str;
          mq.write(str);
          assert.equal(mq.latex(), latex);
        }
        assertParsesLatex('');
        assertParsesLatex(' ', '');
        assertParsesLatex('{}', '');
        assertParsesLatex('   {}{} {{{}}  }', '');
      });

      test('overflow triggers automatic horizontal scroll', function (done) {
        var mqEl = mq.el();
        var rootEl = mq.__controller.root.domFrag().oneElement();
        var cursor = mq.__controller.cursor;

        $(mqEl).width(10);
        var previousScrollLeft = rootEl.scrollLeft;

        mq.write('abc');
        setTimeout(afterScroll, 150);

        function afterScroll() {
          cursor.show();

          try {
            assert.ok(
              rootEl.scrollLeft > previousScrollLeft,
              'scrolls on write'
            );
            assert.ok(
              mqEl.getBoundingClientRect().right >
                cursor.domFrag().firstElement().getBoundingClientRect().right,
              'cursor right end is inside the field'
            );
          } catch (error) {
            done(error);
            return;
          }

          done();
        }
      });

      suite('\\sum', function () {
        test('basic', function () {
          mq.write('\\sum_{n=0}^5');
          assert.equal(mq.latex(), '\\sum_{n=0}^{5}');
          mq.write('x^n');
          assert.equal(mq.latex(), '\\sum_{n=0}^{5}x^{n}');
        });

        test('only lower bound', function () {
          mq.write('\\sum_{n=0}');
          assert.equal(mq.latex(), '\\sum_{n=0}^{ }');
          mq.write('x^n');
          assert.equal(mq.latex(), '\\sum_{n=0}^{ }x^{n}');
        });

        test('only upper bound', function () {
          mq.write('\\sum^5');
          assert.equal(mq.latex(), '\\sum_{ }^{5}');
          mq.write('x^n');
          assert.equal(mq.latex(), '\\sum_{ }^{5}x^{n}');
        });
      });

      suite('\\lim', function () {
        test('empty', function () {
          mq.latex('\\lim');
          assert.equal(mq.latex(), '\\lim_{ }');

          mq.keystroke('Left').typedText('x');
          assert.equal(mq.latex(), '\\lim_{x}');
        });

        test('nonempty', function () {
          mq.latex('\\lim_x');
          assert.equal(mq.latex(), '\\lim_{x}');

          mq.keystroke('Left').typedText('y');
          assert.equal(mq.latex(), '\\lim_{xy}');
        });
      });

      suite('\\token', function () {
        test('parsing and serializing', function () {
          mq.latex('\\token{12}');
          assert.equal(mq.latex(), '\\token{12}');
        });
      });

      suite('\\tokenName', function () {
        test('parsing and serializing', function () {
          mq.latex('\\tokenName{12}');
          assert.equal(mq.latex(), '\\tokenName{12}');
        });
      });
    });

    suite('setting .selection()', function () {
      test('cursor only', function () {
        mq.latex(
          '\\sqrt{2}+1+\\frac{1}{\\sqrt{2}}+\\sqrt{\\sqrt{\\sqrt{\\frac{1}{2+2}}}}'
        );
        mq.clearSelection();
        mq.keystroke('Ctrl-Home');

        function assertSelectionCanBeSet(key) {
          if (key) {
            mq.keystroke(key);
          }

          const original = mq.selection();
          mq.clearSelection();
          mq.selection(original);
          const restored = mq.selection();

          assert.equal(
            JSON.stringify(restored, null, 2),
            JSON.stringify(original, null, 2)
          );
        }

        // run from left to right asserting that we can reset the cursor position in every position
        assertSelectionCanBeSet();
        for (let i = 0; i < 26; i++) {
          assertSelectionCanBeSet('Right');
        }

        const selectionAfterLoop = mq.selection();
        assertSelectionCanBeSet('Right');
        const selectionAfterFirstRight = mq.selection();
        assert.equal(
          selectionAfterLoop.endIndex + 1,
          selectionAfterFirstRight.endIndex,
          'this right arrow does move selection after the loop'
        );

        assertSelectionCanBeSet('Right');
        const selectionAftersecondRight = mq.selection();
        assert.equal(
          selectionAfterFirstRight.endIndex,
          selectionAftersecondRight.endIndex,
          'we have reached the end'
        );
      });
      test('does not update selection if latex does not match', function () {
        const startingLatex = 'abcdefghi';
        mq.latex(startingLatex);
        mq.keystroke('Ctrl-Home');
        mq.keystroke('Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        const originalSelection = mq.selection();

        mq.keystroke('Backspace');
        const selectionAfterBackspace = mq.selection();

        mq.selection(originalSelection);
        const failedRestoredSelection = mq.selection();

        mq.latex(startingLatex);
        mq.selection(originalSelection);
        const successfulRestoredSelection = mq.selection();

        assert.ok(
          JSON.stringify(originalSelection, null, 2) !==
            JSON.stringify(selectionAfterBackspace, null, 2),
          'selection changed after backspace'
        );

        assert.equal(
          JSON.stringify(selectionAfterBackspace, null, 2),
          JSON.stringify(failedRestoredSelection, null, 2),
          'selection not mutated if latex has changed'
        );

        assert.equal(
          JSON.stringify(originalSelection, null, 2),
          JSON.stringify(successfulRestoredSelection, null, 2),
          'can restore selection succesfully if latex matches'
        );
      });
      test('empty latex still has a selection', function () {
        mq.latex('');

        const emptySelection = mq.selection();
        assert.equal(
          emptySelection.startIndex,
          0,
          'empty selection has startIndex=0'
        );
        assert.equal(
          emptySelection.endIndex,
          0,
          'empty selection has endIndex=0'
        );

        mq.latex('abc');
        const abcSelection = mq.selection();

        mq.selection(emptySelection);
        const failedRestoredSelection = mq.selection();

        assert.equal(
          JSON.stringify(abcSelection, null, 2),
          JSON.stringify(failedRestoredSelection, null, 2),
          'restoring selection failed'
        );

        mq.latex('');
        mq.selection(emptySelection);
        const successfulRestoredSelection = mq.selection();
        assert.equal(
          JSON.stringify(emptySelection, null, 2),
          JSON.stringify(successfulRestoredSelection, null, 2),
          'restoring selection failed'
        );
      });
      test('always restores selection with cursor left of anticursor', function () {
        mq.latex('abc');
        const endSelection = mq.selection();
        assert.equal(
          endSelection.startIndex,
          3,
          'endSelection has startIndex=3'
        );
        assert.equal(endSelection.endIndex, 3, 'endSelection has endIndex=3');

        mq.keystroke('Shift-Left');
        mq.keystroke('Shift-Left');
        mq.keystroke('Shift-Left');
        const rightToLeftSelection = mq.selection();
        assert.equal(
          rightToLeftSelection.startIndex,
          0,
          'rightToLeft has startIndex=0'
        );
        assert.equal(
          rightToLeftSelection.endIndex,
          3,
          'rightToLeft has endIndex=3'
        );

        mq.keystroke('Ctrl-Home');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        const leftToRightSelection = mq.selection();
        assert.equal(
          rightToLeftSelection.startIndex,
          0,
          'rightToLeft has startIndex=0'
        );
        assert.equal(
          rightToLeftSelection.endIndex,
          3,
          'rightToLeft has endIndex=3'
        );

        mq.selection(endSelection);
        assert.equal(
          mq.selection().startIndex,
          3,
          'restored endSelection has startIndex=3'
        );
        assert.equal(
          mq.selection().endIndex,
          3,
          'restored endSelection has endIndex=3'
        );

        mq.selection(rightToLeftSelection);
        mq.keystroke('Shift-Right');
        assert.equal(
          mq.selection().startIndex,
          1,
          'Shift-Right moves head to right'
        );
        mq.keystroke('Shift-Left');
        assert.equal(
          mq.selection().startIndex,
          0,
          'Shift-Left moves head to left'
        );
        mq.keystroke('Shift-Left');
        assert.equal(
          mq.selection().startIndex,
          0,
          'Shift-Left now does nothing'
        );
        mq.keystroke('Shift-Right');
        assert.equal(
          mq.selection().startIndex,
          1,
          'Shift-Right moves head to right'
        );

        mq.selection(endSelection);
        mq.selection(leftToRightSelection);
        mq.keystroke('Shift-Right');
        assert.equal(
          mq.selection().startIndex,
          1,
          'Shift-Right moves head to right'
        );
        mq.keystroke('Shift-Left');
        assert.equal(
          mq.selection().startIndex,
          0,
          'Shift-Left moves head to left'
        );
        mq.keystroke('Shift-Left');
        assert.equal(
          mq.selection().startIndex,
          0,
          'Shift-Left now does nothing'
        );
        mq.keystroke('Shift-Right');
        assert.equal(
          mq.selection().startIndex,
          1,
          'Shift-Right moves head to right'
        );
      });
      test('entire selection works', function () {
        mq.latex('abc');
        mq.select();

        const entireSelection = mq.selection();
        assert.equal(entireSelection.startIndex, 0, 'startIndex = 0');
        assert.equal(entireSelection.endIndex, 3, 'endIndex = 3');

        mq.clearSelection();
        const clearedSelection = mq.selection();
        assert.equal(clearedSelection.startIndex, 0, 'cleared startIndex = 0');
        assert.equal(clearedSelection.endIndex, 0, 'cleared endIndex = 0');
        mq.selection(entireSelection);
        const restoredSelection = mq.selection();
        console.log('restoredSelection: ', restoredSelection);
        assert.equal(
          JSON.stringify(restoredSelection, null, 2),
          JSON.stringify(entireSelection, null, 2),
          'can restore entire selection'
        );
      });
      test('simple selection', function () {
        mq.latex('abcdefghi');

        mq.clearSelection();
        mq.keystroke('Ctrl-Home');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');

        const originalSnapShot = mq.selection();
        mq.clearSelection();
        mq.selection(originalSnapShot);

        const restoredSnapShot = mq.selection();
        assert.equal(
          JSON.stringify(restoredSnapShot, null, 2),
          JSON.stringify(originalSnapShot, null, 2),
          'can restore selection'
        );
        assert.equal(restoredSnapShot.startIndex, 0, 'has correct startIndex');
        assert.equal(restoredSnapShot.endIndex, 5, 'has correct endIndex');
      });

      test('complicated latex', function () {
        mq.latex(
          '1+\\frac{1}{\\sqrt{2}}+\\sqrt{\\sqrt{\\sqrt{\\frac{1}{2+2}}}}'
        );

        mq.clearSelection();
        mq.keystroke('Ctrl-Home');
        mq.keystroke('Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');
        mq.keystroke('Shift-Right');

        const originalSnapShot = mq.selection();
        mq.clearSelection();
        mq.selection(originalSnapShot);
        const restoredSnapShot = mq.selection();
        assert.equal(
          JSON.stringify(restoredSnapShot, null, 2),
          JSON.stringify(originalSnapShot, null, 2),
          'can restore selection'
        );
        assert.equal(restoredSnapShot.startIndex, 1, 'has correct startIndex');
        assert.equal(restoredSnapShot.endIndex, 55, 'has correct endIndex');
      });
    });

    suite('reading .selection()', function () {
      var mq2;
      setup(function () {
        mq2 = MQ.MathField($('<span></span>').appendTo('#mock')[0]);
      });

      function assertSelection(str, expected, commands) {
        mq.latex(str);
        commands.split(' ').forEach((cmd) => {
          if (!cmd) return;
          switch (cmd) {
            case 'Blur':
              mq.blur();
              break;
            case 'Start':
              mq.keystroke('Ctrl-Home');
              break;
            default:
              mq.keystroke(cmd);
          }
        });

        var expectedLatex = expected.replace(/[|]/g, '');
        var expectedStart = expected.indexOf('|');
        var expectedEnd = expected.lastIndexOf('|');
        if (expectedStart !== expectedEnd) {
          expectedEnd -= 1; // ignore the first | character insertted into our expectation of a selection
        }

        var sel = mq.selection();
        var actualFormattedParts = sel.latex.split('');
        if (sel.startIndex !== -1) {
          if (sel.endIndex > sel.startIndex) {
            actualFormattedParts.splice(sel.endIndex, 0, '|');
          }
          actualFormattedParts.splice(sel.startIndex, 0, '|');
        }
        var actualFormattedLatex = actualFormattedParts.join('');
        //if (expected !== actualFormattedLatex) debugger;
        assert.equal(expected, actualFormattedLatex, 'formatted latex');
        assert.equal(sel.latex, expectedLatex, 'actual latex');

        // if (sel.startIndex !== expectedStart) debugger;
        assert.equal(sel.startIndex, expectedStart, 'start position');
        assert.equal(sel.endIndex, expectedEnd, 'end position');

        // build a separate mq, set the latex, and try to restore the selection.
        // double check that the result from reading the selection matches what
        // we tried setting
        const originalSnapShot = mq.selection();
        mq2.latex('');
        mq2.latex(originalSnapShot.latex);
        mq2.selection(originalSnapShot);
        const restoredSnapShot = mq2.selection();
        assert.equal(
          JSON.stringify(restoredSnapShot, null, 2),
          JSON.stringify(originalSnapShot, null, 2),
          'can restore selection'
        );
      }

      function executeCases(cases, startKeys, repeatKey) {
        for (var latex in cases) {
          var keys = startKeys.slice();
          cases[latex].forEach((_case) => {
            assertSelection(latex, _case, keys.join(' '));
            keys.push(repeatKey);
          });
        }
      }

      test('not focused still returns default cursor position', function () {
        assertSelection('', '|', 'Blur');
        assertSelection(' ', '|', 'Blur');
        assertSelection('{}', '|', 'Blur');
        assertSelection('   {}{} {{{}}  }', '|', 'Blur');
        assertSelection('y=2', 'y=2|', 'Blur');
        assertSelection(
          '\\frac{d}{dx}\\sqrt{x}=',
          '\\frac{d}{dx}\\sqrt{x}=|',
          'Blur'
        );
      });

      test('move cursor left from end', function () {
        var cases = {
          '': ['|', '|'],
          '   {}{} {{{}}  }': ['|', '|'],
          'y=2': ['y=2|', 'y=|2', 'y|=2', '|y=2', '|y=2'],
          '\\frac{d}{dx}\\sqrt{x}=': [
            '\\frac{d}{dx}\\sqrt{x}=|',
            '\\frac{d}{dx}\\sqrt{x}|=',
            '\\frac{d}{dx}\\sqrt{x|}=',
            '\\frac{d}{dx}\\sqrt{|x}=',
            '\\frac{d}{dx}|\\sqrt{x}=',
            '\\frac{d}{dx|}\\sqrt{x}=',
            '\\frac{d}{d|x}\\sqrt{x}=',
            '\\frac{d}{|dx}\\sqrt{x}=',
            '\\frac{d|}{dx}\\sqrt{x}=',
            '\\frac{|d}{dx}\\sqrt{x}=',
            '|\\frac{d}{dx}\\sqrt{x}=',
            '|\\frac{d}{dx}\\sqrt{x}='
          ]
        };

        executeCases(cases, [], 'Left');
      });

      test('move cursor right from start', function () {
        var cases = {
          '': ['|', '|'],
          '   {}{} {{{}}  }': ['|', '|'],
          'y=2': ['|y=2', 'y|=2', 'y=|2', 'y=2|', 'y=2|'],
          '\\frac{d}{dx}\\sqrt{x}=': [
            '|\\frac{d}{dx}\\sqrt{x}=',
            '\\frac{|d}{dx}\\sqrt{x}=',
            '\\frac{d|}{dx}\\sqrt{x}=',
            '\\frac{d}{|dx}\\sqrt{x}=',
            '\\frac{d}{d|x}\\sqrt{x}=',
            '\\frac{d}{dx|}\\sqrt{x}=',
            '\\frac{d}{dx}|\\sqrt{x}=',
            '\\frac{d}{dx}\\sqrt{|x}=',
            '\\frac{d}{dx}\\sqrt{x|}=',
            '\\frac{d}{dx}\\sqrt{x}|=',
            '\\frac{d}{dx}\\sqrt{x}=|',
            '\\frac{d}{dx}\\sqrt{x}=|'
          ]
        };

        executeCases(cases, ['Start'], 'Right');
      });

      test('shift select leftward', function () {
        var cases = {
          '': ['|', '|'],
          '   {}{} {{{}}  }': ['|', '|'],
          'y=2': ['y=2|', 'y=|2|', 'y|=2|', '|y=2|', '|y=2|'],
          '\\frac{d}{dx}\\sqrt{x}=': [
            '\\frac{d}{dx}\\sqrt{x}=|',
            '\\frac{d}{dx}\\sqrt{x}|=|',
            '\\frac{d}{dx}|\\sqrt{x}=|',
            '|\\frac{d}{dx}\\sqrt{x}=|',
            '|\\frac{d}{dx}\\sqrt{x}=|'
          ]
        };

        executeCases(cases, [], 'Shift-Left');
      });

      test('shift select rightward', function () {
        var cases = {
          '': ['|', '|'],
          '   {}{} {{{}}  }': ['|', '|'],
          'y=2': ['|y=2', '|y|=2', '|y=|2', '|y=2|', '|y=2|'],
          '\\frac{d}{dx}\\sqrt{x}=': [
            '|\\frac{d}{dx}\\sqrt{x}=',
            '|\\frac{d}{dx}|\\sqrt{x}=',
            '|\\frac{d}{dx}\\sqrt{x}|=',
            '|\\frac{d}{dx}\\sqrt{x}=|',
            '|\\frac{d}{dx}\\sqrt{x}=|'
          ]
        };

        executeCases(cases, ['Start'], 'Shift-Right');
      });

      test('still cleans the latex', function () {
        var leftCases = {
          '\\sin\\cos': [
            '\\sin\\cos|',
            '\\sin\\co|s',
            '\\sin\\c|os',
            '\\sin|\\cos',
            '\\si|n\\cos',
            '\\s|in\\cos',
            '|\\sin\\cos'
          ],
          '\\sin\\left(\\right)': [
            '\\sin\\left(\\right)|',
            '\\sin\\left(|\\right)',
            '\\sin|\\left(\\right)',
            '\\si|n\\left(\\right)',
            '\\s|in\\left(\\right)',
            '|\\sin\\left(\\right)'
          ],
          '\\sum _{n=0}^{100}': [
            '\\sum_{n=0}^{100}|',
            '\\sum_{n=0}^{100|}',
            '\\sum_{n=0}^{10|0}',
            '\\sum_{n=0}^{1|00}',
            '\\sum_{n=0}^{|100}',
            '\\sum_{n=0|}^{100}',
            '\\sum_{n=|0}^{100}',
            '\\sum_{n|=0}^{100}',
            '\\sum_{|n=0}^{100}',
            '|\\sum_{n=0}^{100}'
          ]
        };

        var leftShiftCases = {
          '\\sin\\left(\\right)': [
            '\\sin\\left(\\right)|',
            '\\sin|\\left(\\right)|',
            '\\si|n\\left(\\right)|',
            '\\s|in\\left(\\right)|',
            '|\\sin\\left(\\right)|'
          ],
          '\\sum _{n=0}^{100}': ['\\sum_{n=0}^{100}|', '|\\sum_{n=0}^{100}|']
        };

        var rightShiftCases = {
          '\\sin\\left(\\right)': [
            '|\\sin\\left(\\right)',
            '|\\s|in\\left(\\right)',
            '|\\si|n\\left(\\right)',
            '|\\sin|\\left(\\right)',
            '|\\sin\\left(\\right)|'
          ]
        };

        var twoShiftLeftCases = {
          '\\sin\\cos': [
            '\\sin\\c|os',
            '\\sin|\\c|os',
            '\\si|n\\c|os',
            '\\s|in\\c|os',
            '|\\sin\\c|os'
          ],
          '\\sin\\cos+': [
            '\\sin\\co|s+',
            '\\sin\\c|o|s+',
            '\\sin|\\co|s+',
            '\\si|n\\co|s+',
            '\\s|in\\co|s+',
            '|\\sin\\co|s+'
          ],
          '\\sin\\cos+\\sin\\cos': [
            '\\sin\\cos+\\sin\\c|os',
            '\\sin\\cos+\\sin|\\c|os',
            '\\sin\\cos+\\si|n\\c|os',
            '\\sin\\cos+\\s|in\\c|os',
            '\\sin\\cos+|\\sin\\c|os',
            '\\sin\\cos|+\\sin\\c|os',
            '\\sin\\co|s+\\sin\\c|os'
          ]
        };

        var fourShiftLeftCases = {
          '\\sin\\cos': ['\\si|n\\cos', '\\s|i|n\\cos', '|\\si|n\\cos'],
          '\\sin\\cos+': [
            '\\sin|\\cos+',
            '\\si|n|\\cos+',
            '\\s|in|\\cos+',
            '|\\sin|\\cos+'
          ],
          '\\sin\\cos+\\sin\\cos': [
            '\\sin\\cos+\\si|n\\cos',
            '\\sin\\cos+\\s|i|n\\cos',
            '\\sin\\cos+|\\si|n\\cos',
            '\\sin\\cos|+\\si|n\\cos',
            '\\sin\\co|s+\\si|n\\cos',
            '\\sin\\c|os+\\si|n\\cos',
            '\\sin|\\cos+\\si|n\\cos',
            '\\si|n\\cos+\\si|n\\cos',
            '\\s|in\\cos+\\si|n\\cos',
            '|\\sin\\cos+\\si|n\\cos'
          ]
        };

        executeCases(leftCases, [], 'Left');
        executeCases(leftShiftCases, [], 'Shift-Left');
        executeCases(rightShiftCases, ['Start'], 'Shift-Right');
        executeCases(twoShiftLeftCases, ['Left Left'], 'Shift-Left');
        executeCases(fourShiftLeftCases, ['Left Left Left Left'], 'Shift-Left');
      });
    });

    test('.domNodeToSpan(...)', function () {
      mq.latex('\\frac{abc}{\\token{1}\\token{2}\\token{3}}');

      function domNodeToSpan(node) {
        const s = mq.domNodeToSpan(node);
        if (!s) return '';
        return `${s.startIndex} ${s.latex.slice(s.startIndex, s.endIndex)}`;
      }

      const root = document.querySelector('#mock .mq-root-block');

      function getSpan(selector) {
        return domNodeToSpan(root.querySelector(selector));
      }

      assert.equal(
        getSpan('.mq-fraction'),
        '0 \\frac{abc}{\\token{1}\\token{2}\\token{3}}'
      );
      assert.equal(getSpan('.mq-numerator'), '6 abc');
      assert.equal(
        getSpan('.mq-denominator'),
        '11 \\token{1}\\token{2}\\token{3}'
      );
      assert.equal(getSpan('.mq-numerator :nth-child(1)'), '6 a');
      assert.equal(getSpan('.mq-numerator :nth-child(2)'), '7 b');
      assert.equal(getSpan('.mq-numerator :nth-child(3)'), '8 c');
      assert.equal(getSpan('.mq-denominator :nth-child(1)'), '11 \\token{1}');
      assert.equal(getSpan('.mq-denominator :nth-child(2)'), '20 \\token{2}');
      assert.equal(getSpan('.mq-denominator :nth-child(3)'), '29 \\token{3}');

      const span1 = document.createElement('span');
      span1.className = 'nest-1';
      const span2 = document.createElement('span');
      span2.className = 'nest-2';
      span1.appendChild(span2);

      // Nested children of non-groups such as tokens should also be treated as the node.
      root.querySelector('.mq-denominator :nth-child(2)').appendChild(span1);

      assert.equal(getSpan('.nest-1'), '20 \\token{2}');
      assert.equal(getSpan('.nest-2'), '20 \\token{2}');

      // Nested children of groups such as numerators should also be treated as the group.
      root.querySelector('.mq-numerator').appendChild(span1);

      assert.equal(getSpan('.nest-1'), '6 abc');
      assert.equal(getSpan('.nest-2'), '6 abc');

      // sin breaks apart.
      mq.latex('\\sin');
      assert.equal(getSpan('.mq-root-block :nth-child(1)'), '0 \\s');
      assert.equal(getSpan('.mq-root-block :nth-child(2)'), '2 i');
      assert.equal(getSpan('.mq-root-block :nth-child(3)'), '3 n');
    });
  });

  suite('\\MathQuillMathField', function () {
    var outer, inner1, inner2;
    setup(function () {
      outer = MQ.StaticMath(
        $(
          '<span>\\frac{\\MathQuillMathField{x_0 + x_1 + x_2}}{\\MathQuillMathField{3}}</span>'
        ).appendTo('#mock')[0]
      );
      inner1 = outer.innerFields[0];
      inner2 = outer.innerFields[1];
    });

    test('initial latex', function () {
      assert.equal(inner1.latex(), 'x_{0}+x_{1}+x_{2}');
      assert.equal(inner2.latex(), '3');
      assert.equal(outer.latex(), '\\frac{x_{0}+x_{1}+x_{2}}{3}');
    });

    test('setting latex', function () {
      inner1.latex('\\sum_{i=0}^N x_i');
      inner2.latex('N');
      assert.equal(inner1.latex(), '\\sum_{i=0}^{N}x_{i}');
      assert.equal(inner2.latex(), 'N');
      assert.equal(outer.latex(), '\\frac{\\sum_{i=0}^{N}x_{i}}{N}');
    });

    test('writing latex', function () {
      inner1.write('+ x_3');
      inner2.write('+ 1');
      assert.equal(inner1.latex(), 'x_{0}+x_{1}+x_{2}+x_{3}');
      assert.equal(inner2.latex(), '3+1');
      assert.equal(outer.latex(), '\\frac{x_{0}+x_{1}+x_{2}+x_{3}}{3+1}');
    });

    test('optional inner field name', function () {
      outer.latex(
        '\\MathQuillMathField[mantissa]{}\\cdot\\MathQuillMathField[base]{}^{\\MathQuillMathField[exp]{}}'
      );
      assert.equal(outer.innerFields.length, 3);

      var mantissa = outer.innerFields.mantissa;
      var base = outer.innerFields.base;
      var exp = outer.innerFields.exp;

      assert.equal(mantissa, outer.innerFields[0]);
      assert.equal(base, outer.innerFields[1]);
      assert.equal(exp, outer.innerFields[2]);

      mantissa.latex('1.2345');
      base.latex('10');
      exp.latex('8');
      assert.equal(outer.latex(), '1.2345\\cdot10^{8}');
    });

    test('make inner field static and then editable', function () {
      outer.latex(
        'y=\\MathQuillMathField[m]{\\textcolor{blue}{m}}x+\\MathQuillMathField[b]{b}'
      );
      assert.equal(outer.innerFields.length, 2);
      // assert.equal(outer.innerFields.m.__controller.container, false);

      outer.innerFields.m.makeStatic();
      assert.equal(outer.innerFields.m.__controller.editable, false);
      assert.equal(
        domFrag(outer.innerFields.m.__controller.container).hasClass(
          'mq-editable-field'
        ),
        false
      );
      assert.equal(outer.innerFields.b.__controller.editable, true);

      //ensure no errors in making static field static
      outer.innerFields.m.makeStatic();
      assert.equal(outer.innerFields.m.__controller.editable, false);
      assert.equal(
        domFrag(outer.innerFields.m.__controller.container).hasClass(
          'mq-editable-field'
        ),
        false
      );
      assert.equal(outer.innerFields.b.__controller.editable, true);

      outer.innerFields.m.makeEditable();
      assert.equal(outer.innerFields.m.__controller.editable, true);
      assert.equal(
        domFrag(outer.innerFields.m.__controller.container).hasClass(
          'mq-editable-field'
        ),
        true
      );
      assert.equal(outer.innerFields.b.__controller.editable, true);

      //ensure no errors with making editable field editable
      outer.innerFields.m.makeEditable();
      assert.equal(outer.innerFields.m.__controller.editable, true);
      assert.equal(
        domFrag(outer.innerFields.m.__controller.container).hasClass(
          'mq-editable-field'
        ),
        true
      );
      assert.equal(outer.innerFields.b.__controller.editable, true);
    });

    test('separate API object', function () {
      var outer2 = MQ(outer.el());
      assert.equal(outer2.innerFields.length, 2);
      assert.equal(outer2.innerFields[0].id, inner1.id);
      assert.equal(outer2.innerFields[1].id, inner2.id);
    });
  });

  suite('error handling', function () {
    var mq;
    setup(function () {
      mq = MQ.MathField($('<span></span>').appendTo('#mock')[0]);
    });

    function testCantParse(title /*, latex...*/) {
      var latex = [].slice.call(arguments, 1);
      test(title, function () {
        for (var i = 0; i < latex.length; i += 1) {
          mq.latex(latex[i]);
          assert.equal(mq.latex(), '', "shouldn't parse '" + latex[i] + "'");
        }
      });
    }

    testCantParse('missing blocks', '\\frac', '\\sqrt', '^', '_');
    testCantParse(
      'unmatched close brace',
      '}',
      ' 1 + 2 } ',
      '1 - {2 + 3} }',
      '\\sqrt{ x }} + \\sqrt{y}'
    );
    testCantParse(
      'unmatched open brace',
      '{',
      '1 * { 2 + 3',
      '\\frac{ \\sqrt x }{{ \\sqrt y}'
    );
    testCantParse(
      'unmatched \\left/\\right',
      '\\left ( 1 + 2 )',
      ' [ 1, 2 \\right ]'
    );
    testCantParse(
      'langlerfish/ranglerfish (checking for confusion with langle/rangle)',
      '\\left\\langlerfish 123\\right\\ranglerfish)'
    );
  });

  test('bare-arg commands, tag-star, old-style envs, text braces', function () {
    // 2-block commands with fewer blocks degrade to a bare leaf instead
    // of failing the whole parse
    assertParsesLatex('\\overset{a}', '\\overset a');
    assertParsesLatex('\\underset{a}', '\\underset a');
    assertParsesLatex('\\frac{1}', '\\frac 1');
    assertParsesLatex('\\binom{n}', '\\binom n');
    // the starred (unparenthesized) tag keeps its star
    assertParsesLatex('\\tag*{1}', '\\tag*{1}');
    assertParsesLatex('\\tag{2}', '\\tag{2}');
    // old-style env names canonicalize to aligned
    assertParsesLatex(
      '\\begin{eqnarray}a&=b\\\\\\end{eqnarray}',
      '\\begin{aligned}a&=b\\\\&\\end{aligned}'
    );
    assertParsesLatex('\\eqnarray x', '\\eqnarray x');
    // one level of nested braces inside text-mode content round-trips
    assertParsesLatex('\\textit{x_{2}}', '\\textit{x_{2}}');
    assertParsesLatex('\\textbf{a{b}c}', '\\textbf{a{b}c}');
    // arrow/relation/binop leaves
    assertParsesLatex('\\rightsquigarrow', '\\rightsquigarrow ');
    assertParsesLatex('\\precnapprox', '\\precnapprox ');
    assertParsesLatex('\\boxtimes', '\\boxtimes ');
    assertParsesLatex('\\varliminf', '\\varliminf _{ }^{ }');
    assertParsesLatex('\\smallint', '\\smallint ');
    // bare xarrows degrade to a glyph leaf; named arrows keep their names
    assertParsesLatex('\\xrightarrow', '\\xrightarrow ');
    assertParsesLatex('\\xhookleftarrow', '\\xhookleftarrow ');
    assertParsesLatex('\\implies', '\\implies ');
    assertParsesLatex('\\iff', '\\iff ');
    assertParsesLatex('\\impliedby', '\\impliedby ');
    assertParsesLatex('\\varGamma', '\\varGamma ');
    assertParsesLatex('\\leqslant', '\\leqslant ');
    assertParsesLatex('\\Join', '\\Join ');
    assertParsesLatex('\\coloneq', '\\coloneq ');
    assertParsesLatex('\\And', '\\And ');
    // declarations, wrappers, and remaining bare-arg cases
    assertParsesLatex('\\tiny', '\\tiny ');
    assertParsesLatex('\\it x', '\\it x');
    assertParsesLatex('\\sf x', '\\sf x');
    assertParsesLatex('\\sf{x}', '\\sf{x}');
    assertParsesLatex('\\ensuremath{x}', '\\ensuremath{x}');
    assertParsesLatex('\\mbox{a b}', '\\mbox{a b}');
    assertParsesLatex('\\mod', '\\mod ');
    assertParsesLatex('\\sideset{^a_b}{^c_d}\\sum', '\\sideset{^a_b}{^c_d}\\sum _{ }^{ }');
    assertParsesLatex(
      '\\newenvironment{foo}{a}{b}',
      '\\newenvironment{foo}{a}{b}'
    );
    // bare \sqrt at EOF is a parse error (matches testCantParse above)
    assertParsesLatex('\\cancelto{0}{x}', '\\cancelto{0}{x}');
    assertParsesLatex('\\intop', '\\intop ');
    assertParsesLatex('\\unlhd', '\\unlhd ');
    // {a\choose b} keeps the infix leaf (Binomial's bare-arg fallback
    // must not shadow \choose's own)
    assertParsesLatex('{a\\choose b}', 'a\\choose b');
    assertParsesLatex('\\choose{a}{b}', '\\binom{a}{b}');
    // \begin{array}[t]{spec} keeps the optional position arg
    assertParsesLatex(
      '\\begin{array}[t]{cc}a&b\\end{array}',
      '\\begin{array}[t]{cc}a&b\\end{array}'
    );
    assertParsesLatex('\\multicolumn{2}{c}{x}', '\\multicolumn{2}{c}{x}');
    assertParsesLatex('\\colon', '\\colon ');
    assertParsesLatex('\\hdots', '\\hdots ');
    assertParsesLatex('\\hfill', '\\hfill ');
    assertParsesLatex('\\noalign{\\hline}', '\\noalign{\\hline }');
    // opt-bracket boxes, raw-arg bookkeeping, starred spacing
    assertParsesLatex('\\makebox[1em][l]{x}', '\\makebox[1em][l]{x}');
    assertParsesLatex('\\framebox[2em]{x}', '\\framebox[2em]{x}');
    assertParsesLatex('\\raisebox{1pt}{x}', '\\raisebox{1pt}{x}');
    assertParsesLatex(
      '\\raisebox{1pt}[0pt][0pt]{x}',
      '\\raisebox{1pt}[0pt][0pt]{x}'
    );
    assertParsesLatex('\\hspace*{1em}', '\\hspace*{1em}');
    assertParsesLatex('\\vspace*{1em}', '\\vspace*{1em}');
    assertParsesLatex('\\setcounter{c}{1}', '\\setcounter{c}{1}');
    assertParsesLatex('\\setlength{l}{1pt}', '\\setlength{l}{1pt}');
    assertParsesLatex('\\arabic{c}', '\\arabic{c}');
    assertParsesLatex('\\newtheorem{thm}{Theorem}', '\\newtheorem{thm}{Theorem}');
    assertParsesLatex('a\\atopwithdelims()b', 'a\\atopwithdelims ()b');
    assertParsesLatex('\\multicolumn{2}{c}{x}', '\\multicolumn{2}{c}{x}');
    // infix \over keeps its leaf (FracNode's bare-\frac fallback must
    // not shadow it); braced args still parse to a real fraction
    assertParsesLatex('a\\over b', 'a\\over b');
    assertParsesLatex('\\over{a}{b}', '\\frac{a}{b}');
    // unknown environments degrade to visible begin/end leaves instead
    // of blanking the cell
    assertParsesLatex(
      '\\begin{foo}x\\end{foo}',
      '\\begin{foo} x\\end{foo}'
    );
    assertParsesLatex('\\end{foo}', '\\end{foo}');
    // null delimiters: \left. and \right. close a pair with a
    // zero-width side (the SVG_SYMBOLS fallback renders nothing)
    assertParsesLatex('\\left(x\\right.', '\\left(x\\right.');
    assertParsesLatex('\\left.x\\right|', '\\left.x\\right|');
    assertParsesLatex(
      '\\displaylines{\\left(x\\right.\\\\ \\left.y\\right)}',
      '\\displaylines{\\left(x\\right.\\\\ \\left.y\\right)}'
    );
    // The worksheet assumption alias serializes as a text marker.
    assertParsesLatex('\\let\\x\\y', '\\text{let}\\x \\y ');
    // Other definition and text-mode commands keep their arguments verbatim.
    assertParsesLatex('\\gdef\\x{y}', '\\gdef\\x{y}');
    assertParsesLatex('\\section{a}', '\\section{a}');
    assertParsesLatex('\\documentclass[12pt]{article}', '\\documentclass[12pt]{article}');
    assertParsesLatex('\\k{x}', '\\k{x}');
    assertParsesLatex('\\item', '\\item ');
    assertParsesLatex('\\item[x]', '\\item [x]');
    assertParsesLatex('\\genfrac(){}{0}{}{a}{b}', '\\genfrac(){}{0}{}{a}{b}');
    // \genfrac inside delimiters: its raw args must not swallow the
    // enclosing \right / \Bigg…\rangle close
    assertParsesLatex(
      '\\left(\\genfrac(){}{0}{}{a}{b}\\right)',
      '\\left(\\genfrac(){}{0}{}{a}{b}\\right)'
    );
    assertParsesLatex(
      '\\Bigg\\langle\\genfrac(){}{0}{}{a}{b}\\Bigg\\rangle',
      '\\Bigg\\langle \\genfrac(){}{0}{}{a}{b}\\Bigg\\rangle '
    );
    assertParsesLatex('\\genfrac\\langle\\rangle{0}{}{a}{b}', '\\genfrac\\langle\\rangle{0}{}{a}{b}');
    // text blocks tolerate nested braces up to depth 3
    assertParsesLatex('\\textbf{a{b{c}d}e}', '\\textbf{a{b{c}d}e}');
    // \verb<delim>text<delim> keeps its delimiter + star
    assertParsesLatex('\\verb|x|', '\\verb|x|');
    assertParsesLatex('\\verb*|x y|', '\\verb*|x y|');
    // \cfrac[lcr] optional alignment is consumed, not misparsed as
    // a { [ } { l ] fraction; canonical emit is \frac
    assertParsesLatex('\\cfrac[l]{a}{b}', '\\frac{a}{b}');
    // \smash[tb] keeps its optional arg
    assertParsesLatex('\\smash[b]{x}', '\\smash[b]{x}');
    assertParsesLatex('\\smash{x}', '\\smash{x}');
    // multi-group text commands stay verbatim
    assertParsesLatex('\\prescript{a}{b}{c}', '\\prescript{a}{b}{c}');
    assertParsesLatex('\\mathchoice{a}{b}{c}{d}', '\\mathchoice{a}{b}{c}{d}');
    assertParsesLatex('\\includegraphics[width=1cm]{x}', '\\includegraphics[width=1cm]{x}');
    assertParsesLatex('\\path{x}', '\\path{x}');
    // \matrix{...} displays as \pmatrix and emits the pmatrix env form
    assertParsesLatex('\\matrix{a&b}', '\\begin{pmatrix}a&b\\end{pmatrix}');
    // TeX boxes keep 'to <dim>'; siunitx + skip commands stay verbatim
    assertParsesLatex('\\hbox to 3em{x}', '\\hbox to 3em{x}');
    assertParsesLatex('\\hbox{x}', '\\hbox {x}');
    assertParsesLatex('\\vbox to 2in{x}', '\\vbox to 2in{x}');
    assertParsesLatex('\\SI{1}{m}', '\\SI{1}{m}');
    assertParsesLatex('\\si{m}', '\\si{m}');
    assertParsesLatex('\\num{1e3}', '\\num{1e3}');
    assertParsesLatex('\\celsius', '\\celsius ');
    assertParsesLatex('\\hskip{3pt}', '\\hskip{3pt}');
    assertParsesLatex('\\kern{2pt}', '\\kern{2pt}');
    assertParsesLatex('\\mathbfsf{x}', '\\mathbfsf{x}');
    assertParsesLatex('\\texteuro', '\\texteuro ');
    assertParsesLatex('\\oldstylenums{0}', '\\oldstylenums{0}');
    // \cases is the env shortcut — a braced group lands in one cell
    assertParsesLatex('\\cases{a&b}', '\\begin{cases}a\\&b\\end{cases}');
    // tabular parses as an array twin (spec + pos + cells)
    assertParsesLatex(
      '\\begin{tabular}{cc}a&b\\end{tabular}',
      '\\begin{tabular}{cc}a&b\\end{tabular}'
    );
    assertParsesLatex(
      '\\begin{tabular}[t]{|c|c|}a&b\\end{tabular}',
      '\\begin{tabular}[t]{|c|c|}a&b\\end{tabular}'
    );
    // unicode-math fonts, primes, colortbl + fancybox commands
    assertParsesLatex('\\symbf{x}', '\\symbf{x}');
    assertParsesLatex('\\cprime', '\\cprime ');
    assertParsesLatex('\\sslash', '\\sslash ');
    assertParsesLatex('\\rowcolor[rgb]{1,0,0}', '\\rowcolor[rgb]{1,0,0}');
    assertParsesLatex('\\dashbox{1}(2,3){x}', '\\dashbox{1}(2,3){x}');
    assertParsesLatex('\\sout{x}', '\\sout{x}');
    // color commands keep an optional [model]
    assertParsesLatex(
      '\\textcolor[rgb]{1,0,0}{x}',
      '\\textcolor[rgb]{1,0,0}{x}'
    );
    assertParsesLatex(
      '\\color[rgb]{1,0,0}x',
      '\\textcolor[rgb]{1,0,0}{x}'
    );
    assertParsesLatex(
      '\\colorbox[rgb]{1,0,0}{x}',
      '\\colorbox[rgb]{1,0,0}{x}'
    );
    assertParsesLatex(
      '\\fcolorbox[rgb]{1,0,0}{0,0,1}{x}',
      '\\fcolorbox[rgb]{1,0,0}{0,0,1}{x}'
    );
    // starred spacing, multicolumn in a grid, misc
    assertParsesLatex('\\hspace*{3pt}', '\\hspace*{3pt}');
    assertParsesLatex('\\vspace*{3pt}', '\\vspace*{3pt}');
    assertParsesLatex(
      '\\begin{array}{cc}\\multicolumn{2}{c}{x}\\end{array}',
      '\\begin{array}{cc}\\multicolumn{2}{c}{x}\\end{array}'
    );
    assertParsesLatex('\\cdashline{1-2}', '\\cdashline{1-2}');
    assertParsesLatex('\\checkmark', '\\checkmark ');
    assertParsesLatex('\\definecolor{c}{rgb}{1,0,0}', '\\definecolor{c}{rgb}{1,0,0}');
    // unknown commands degrade to verbatim leaves instead of
    // blanking the whole field
    assertParsesLatex('x\\foo y', 'x\\foo y');
    assertParsesLatex('\\expandafter\\foo', '\\expandafter  \\foo ');
    // a registered command missing its braces degrades to a leaf
    assertParsesLatex('\\frac{a}', '\\frac a');
    assertParsesLatex(
      '\\begin{matrix}a&\\frac{x}\\end{matrix}',
      '\\begin{matrix}a&\\frac x\\end{matrix}'
    );
    // env spec args: subarray {spec}, alignat {n}
    assertParsesLatex(
      '\\begin{subarray}{c}a\\\\b\\end{subarray}',
      '\\begin{subarray}{c}a\\\\b\\end{subarray}'
    );
    assertParsesLatex(
      '\\begin{alignat}{2}a&=b\\end{alignat}',
      '\\begin{alignat}{2}a&=b\\end{alignat}'
    );
    assertParsesLatex(
      '\\begin{alignedat}{2}a&=b\\end{alignedat}',
      '\\begin{alignedat}{2}a&=b\\end{alignedat}'
    );
    // font-family switches, font commands, TeX primitives
    assertParsesLatex('\\bfseries x', '\\bfseries  x');
    assertParsesLatex('\\usefont{T1}{cmr}{m}{n}', '\\usefont{T1}{cmr}{m}{n}');
    assertParsesLatex('\\fontsize{10}{12}', '\\fontsize{10}{12}');
    assertParsesLatex('\\selectfont', '\\selectfont  ');
    assertParsesLatex('\\everymath{x}', '\\everymath{x}');
    assertParsesLatex('\\ifmmode', '\\ifmmode  ');
    assertParsesLatex('\\expandafter', '\\expandafter  ');
    assertParsesLatex('\\romannumeral', '\\romannumeral  ');
  });
});
