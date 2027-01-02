'use strict';
// Every utility process starts here (installOutboundPolicy.cjs), because
// Electron does not preload a script into one: the policy first, then the
// script it was started for, which finds its arguments where it expects them.
require('./installNodePolicy.cjs');
process.argv.splice(1, 1);
require(process.argv[1]);
