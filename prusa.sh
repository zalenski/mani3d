#!/usr/bin/env bash

usage() {
    echo "Usage: $0 {export|viewer} model.3mf [PrusaSlicer options ...]" >&2
    exit 2
}

[[ $# -ge 2 ]] || usage
operation=$1
model=$2
shift 2

prusa=${PRUSA_SLICER:-"/Applications/Original Prusa Drivers/PrusaSlicer.app/Contents/MacOS/PrusaSlicer"}
options=(
    # Enable these three presets together.
    # --printer-profile "Original Prusa MK4 Input Shaper 0.4 nozzle"
    # --print-profile "0.20mm SPEED @MK4IS 0.4"
    # --material-profile "Prusament PETG @PGIS"
)

case "$operation" in
    export)
        options+=(
            --export-gcode
            # --center 125,105
            # --binary-gcode
            # --output "${model%.*}.bgcode"
        )
        exec "$prusa" "${options[@]}" "$model" "$@"
        ;;
    viewer)
        # nohup?
        "$prusa" "${options[@]}" "$model" "$@" >/dev/null 2>&1 &
        ;;
    *) usage ;;
esac
