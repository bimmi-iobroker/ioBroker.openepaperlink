/** Answer of `checkQr` for one code. */
export interface CodeCheck {
    id: string;
    reason?: string;
}

const GOOD = 'QR code: well readable';
const REASONS: Record<string, string> = {
    'hard to read': 'QR code: hard to read, only from close up and not with every phone. A shorter content helps.',
    'too small': 'QR code: the content is too long for this tag, the code is left out.',
    'name missing': 'QR code: the Wi-Fi name is missing, the code is left out.',
    'password missing': 'QR code: the password is missing, the code is left out.',
    'text missing': 'QR code: the link or text is missing, the code is left out.',
    'security not supported': 'QR code: this encryption does not work with a QR code, the code is left out.',
};

/** Message keys of the check (for the translation check). */
export const CODE_CHECK_MESSAGES = [GOOD, ...Object.values(REASONS)];

/**
 * Messages for the codes of a layout, each once.
 *
 * @param codes answer of `checkQr`
 * @returns message keys
 */
export function codeNotices(codes: readonly CodeCheck[]): { text: string; good: boolean }[] {
    const texts = new Set(codes.map(code => (code.reason ? (REASONS[code.reason] ?? code.reason) : GOOD)));
    return [...texts].map(text => ({ text, good: text === GOOD }));
}
