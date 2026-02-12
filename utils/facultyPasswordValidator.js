/**
 * Faculty Password Validator
 * 
 * Validates faculty account passwords according to security requirements:
 * - Minimum 6 characters
 * - At least 1 numeric digit
 * - At least 1 special character
 * 
 * This validator applies ONLY to faculty accounts and not to other roles.
 */

/**
 * Validate faculty password format
 * 
 * @param {string} password - The password to validate
 * @returns {object} { isValid: boolean, error: string|null }
 */
export const validateFacultyPassword = (password) => {
  const trimmedPassword = password ? password.trim() : '';

  if (!trimmedPassword) {
    return {
      isValid: false,
      error: 'Password is required'
    };
  }

  if (trimmedPassword.length < 6) {
    return {
      isValid: false,
      error: 'Password must be at least 6 characters long'
    };
  }

  if (!/\d/.test(trimmedPassword)) {
    return {
      isValid: false,
      error: 'Password must contain at least one number'
    };
  }

  if (!/[!@#$%^&*(),.?":{}|<>]/.test(trimmedPassword)) {
    return {
      isValid: false,
      error: 'Password must contain at least one special character'
    };
  }

  return {
    isValid: true,
    error: null
  };
};

/**
 * Calculate password strength
 * 
 * @param {string} password 
 * @returns {object} { score: number, label: string, color: string }
 */
export const calculatePasswordStrength = (password) => {
  if (!password) return { score: 0, label: '', color: '#ccc' };

  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 10) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[!@#$%^&*(),.?":{}|<>]/.test(password)) score += 1;
  if (/[A-Z]/.test(password)) score += 1;

  if (score <= 2) return { score, label: 'Weak', color: '#e74c3c' };
  if (score <= 4) return { score, label: 'Medium', color: '#f39c12' };
  return { score, label: 'Strong', color: '#27ae60' };
};

/**
 * Check if a password matches faculty security requirements (used for UI feedback)
 * 
 * @param {string} password - The password to check
 * @returns {boolean} True if password meets requirements
 */
export const isFacultyPasswordValid = (password) => {
  const validation = validateFacultyPassword(password);
  return validation.isValid;
};

