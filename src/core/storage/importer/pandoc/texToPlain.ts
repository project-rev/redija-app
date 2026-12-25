const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ',
  sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

const SYMBOLS: Record<string, string> = {
  times: '×', cdot: '·', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', approx: '≈', in: '∈', infty: '∞',
  sum: 'Σ', prod: '∏', rightarrow: '→', to: '→', leftarrow: '←', pm: '±', ldots: '…', dots: '…', partial: '∂',
  nabla: '∇', sqrt: '√',
};

const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
};

/**
 * Texto legível (Unicode) para uma fórmula TeX curta, usada em campos de texto puro como a lista de
 * símbolos (`\Delta W` → "ΔW", `r_{\text{LoRA}}` → "r_LoRA"). Não pretende ser um conversor completo.
 */
export function texToPlain(tex: string): string {
  let out = tex;
  for (let i = 0; i < 3; i++) {
    out = out.replace(/\\(?:text|mathrm|mathbf|mathit|textbf|textit|operatorname)\s*\{([^{}]*)\}/g, '$1');
  }
  out = out
    .replace(/\\([A-Za-z]+)(\s*)/g, (_whole, name: string, ws: string) => {
      if (GREEK[name]) return GREEK[name];
      if (SYMBOLS[name]) return SYMBOLS[name] + (ws ? ' ' : '');
      return '';
    })
    .replace(/\\([{}_%&#$])/g, '$1')
    .replace(/_\{?(\d+)\}?/g, (_w, digits: string) => [...digits].map((d) => SUBSCRIPT[d] ?? d).join(''))
    .replace(/_\{([^{}]*)\}/g, '_$1')
    .replace(/\^\{([^{}]*)\}/g, '^$1')
    .replace(/[{}]/g, '');
  return out.replace(/\s+/g, ' ').trim();
}
