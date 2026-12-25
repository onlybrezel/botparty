import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// One second is too short when all checks run at once.
configure({ asyncUtilTimeout: 4_000 });
