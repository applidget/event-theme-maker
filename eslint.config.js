const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                ...globals.node
            }
        },
        rules: {}
    },
    {
        files: ['test/fixtures/**/assets/**/*.js'],
        languageOptions: {
            globals: {
                ...globals.browser
            }
        }
    }
];
