// Side-effect module: imported near the top of app/_layout.tsx so the Text
// wrapper is in place before screen modules render. See utils/fontScale.ts.
import { installFontScaling } from './fontScale';

installFontScaling();
