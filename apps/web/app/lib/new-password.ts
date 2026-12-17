export const newPasswordHint = 'Use 12 to 128 characters with an uppercase letter, a lowercase letter, a number and a symbol.';

export const newPasswordConstraints = {
  minLength: 12,
  maxLength: 128,
  pattern: '(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).*',
  title: newPasswordHint,
};
