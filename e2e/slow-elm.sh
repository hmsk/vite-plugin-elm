#!/bin/sh
# elm that takes two seconds longer to give its result, for a file to change in the meantime.
# Runs where elm.json is, as the plugin runs elm
node_modules/.bin/elm "$@"
status=$?
sleep 2
exit $status
