# Request a pilot page

The source of `/welcome/pilot/`. Astryx and React run only while building; visitors get plain HTML and a small script.

    npm ci
    npx astryx theme build src/theme/famsTheme.ts   # after changing the theme
    npm run build                                    # writes ../public/welcome/pilot, which is committed

The form's choices are also listed in `backend/src/owner/pilots.ts`. Change both together.
