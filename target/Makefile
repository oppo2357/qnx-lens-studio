# QNX SDP 8.0 Companion Target Makefile
# Requires QNX SDP 8.0 environment (source ~/qnx800/qnxsdp-env.sh)

QCC ?= qcc
CFLAGS ?= -O2 -Wall -Wextra -std=c11
LDFLAGS ?= -lslog2

.PHONY: all rpi5 qemu ifs-rpi5 ifs-qemu clean

all: qemu

rpi5: qnx8_telemetry_probe.c
	$(QCC) -Vgcc_ntoaarch64le $(CFLAGS) -o qnx8_telemetry_probe.aarch64le qnx8_telemetry_probe.c $(LDFLAGS)

qemu: qnx8_telemetry_probe.c
	$(QCC) -Vgcc_ntox86_64 $(CFLAGS) -o qnx8_telemetry_probe.x86_64 qnx8_telemetry_probe.c $(LDFLAGS)

ifs-rpi5: rpi5-robotics.build
	node ../cli/qnx-lens.mjs lint rpi5-robotics.build
	mkifs -v rpi5-robotics.build qnx8-rpi5-robotics.ifs

ifs-qemu: qemu-x86_64-dev.build
	node ../cli/qnx-lens.mjs lint qemu-x86_64-dev.build
	mkifs -v qemu-x86_64-dev.build qnx8-qemu-x86_64.ifs

clean:
	rm -f qnx8_telemetry_probe.aarch64le qnx8_telemetry_probe.x86_64 *.ifs
