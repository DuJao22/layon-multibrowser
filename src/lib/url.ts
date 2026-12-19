/**
 * Normalizes and validates user-entered URLs before sending to the backend API.
 * Rejects non-HTTP(S) schemes like javascript: or data:.
 */
export function normalizeTargetUrl(raw: string): { valid: boolean; url: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, url: '' };
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return {
      valid: false,
      url: '',
      error: 'Esquema de URL não permitido. Use http:// ou https://.',
    };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        url: '',
        error: 'Informe uma URL válida começando com http:// ou https://.',
      };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.') && parsed.hostname !== 'localhost') {
      return {
        valid: false,
        url: '',
        error: 'Domínio inválido. Exemplo: https://exemplo.com.br',
      };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return {
      valid: false,
      url: '',
      error: 'URL inválida. Exemplo: https://exemplo.com.br',
    };
  }
}

export function isSafeDisplayImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function formatTimestamp(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}
