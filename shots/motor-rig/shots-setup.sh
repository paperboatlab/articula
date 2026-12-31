#!/bin/sh
# the example is licensed with its toolkit, so it is copied here and not kept in this folder
set -e
paperboat example copy arduino/motor-rig --to .
mv motor-rig/* .
rmdir motor-rig
