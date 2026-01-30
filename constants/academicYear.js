// Global academic year setting used for display mapping.
// FIXED MAPPING: Year 1 = 2025, Year 2 = 2024, Year 3 = 2023, Year 4 = 2022.
// DO NOT CHANGE THIS VALUE - It is intentionally fixed to 2025.
const _currentAcademicYear = 2025;

// Getter function for current academic year (Mapping Base)
// Always returns 2025 - this is a FIXED value
export const getCurrentAcademicYear = () => _currentAcademicYear;

// This function is deprecated and should not be used
// The academic year is FIXED at 2025 and should not be changed
export const setCurrentAcademicYear = (year) => {
  console.warn('⚠️ setCurrentAcademicYear is deprecated - Academic year is FIXED at 2025');
  // Do nothing - prevent any changes to the academic year
};

/**
 * Get the joining/batch year for a specific level based on the 2025 mapping.
 * Year 1 -> 2025
 * Year 2 -> 2024
 * Year 3 -> 2023
 * Year 4 -> 2022
 */
export const getJoiningYearForLevel = (yearLevel) => {
  const level = parseInt(yearLevel, 10) || 1;
  return _currentAcademicYear - (level - 1);
};

/**
 * Standard utility for a unified display label
 * e.g., "Year 1 (2025)"
 */
export const getYearDisplayLabel = (yearLevel) => {
  const level = parseInt(yearLevel, 10) || 1;
  const cohort = getJoiningYearForLevel(level);
  return `Year ${level} – ${cohort}`;
};
