import { describe, expect, it, vi } from "vitest";
import {
  findReconnectCandidate,
  hasUniqueReconnectCandidate,
  subscribeKnownDeviceChanges,
} from "./known-devices.ts";
import type { SerialPortInfo, SerialPortLike } from "./web-serial.ts";

function mockSerialPort(info: SerialPortInfo): SerialPortLike {
  return {
    readable: null,
    writable: null,
    getInfo: () => info,
    open: async () => {},
    close: async () => {},
  };
}

function mockUsbDevice(id: string): USBDevice {
  return { serialNumber: id } as unknown as USBDevice;
}

describe("findReconnectCandidate", () => {
  it("handles 0, 1, and 2 remembered WebUSB devices", async () => {
    const empty = await findReconnectCandidate("webusb", "zeeweii", {
      getKnownDevices: async () => [],
    });
    expect(empty).toEqual({ kind: "usb", count: 0, candidate: null });

    const dev1 = mockUsbDevice("one");
    const single = await findReconnectCandidate("webusb", "zeeweii", {
      getKnownDevices: async () => [dev1],
    });
    expect(single).toEqual({ kind: "usb", count: 1, candidate: dev1 });

    const dev2 = mockUsbDevice("two");
    const multiple = await findReconnectCandidate("webusb", "zeeweii", {
      getKnownDevices: async () => [dev1, dev2],
    });
    expect(multiple).toEqual({ kind: "usb", count: 2, candidate: null });
  });

  it("filters Web Serial ports by device family and handles multiple matches", async () => {
    const ch340 = mockSerialPort({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    const unrelated = mockSerialPort({ usbVendorId: 0x1234, usbProductId: 0x5678 });

    const single = await findReconnectCandidate("webserial", "auto", {
      getKnownPorts: async () => [ch340, unrelated],
    });
    expect(single).toEqual({
      kind: "serial",
      count: 1,
      candidate: { port: ch340, detected: "zeeweii" },
    });

    const ch340Second = mockSerialPort({ usbVendorId: 0x1a86, usbProductId: 0x5523 });
    const multiple = await findReconnectCandidate("webserial", "zeeweii", {
      getKnownPorts: async () => [ch340, ch340Second],
    });
    expect(multiple).toEqual({ kind: "serial", count: 2, candidate: null });
  });

  it("uses Web Serial for openosc even when mode is webusb", async () => {
    const openOscPort = mockSerialPort({ usbVendorId: 0x0483, usbProductId: 0x572a });
    const ch340Port = mockSerialPort({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    const getKnownDevices = vi.fn(async () => [mockUsbDevice("ignored")]);

    const result = await findReconnectCandidate("webusb", "openosc", {
      getKnownPorts: async () => [ch340Port, openOscPort],
      getKnownDevices,
    });

    expect(getKnownDevices).not.toHaveBeenCalled();
    expect(result).toEqual({
      kind: "serial",
      count: 1,
      candidate: { port: openOscPort, detected: "openosc" },
    });
  });
});

describe("hasUniqueReconnectCandidate", () => {
  it("returns true for 1 match, false for 0 or 2 matches, and false on rejection", async () => {
    expect(
      await hasUniqueReconnectCandidate("webusb", "zeeweii", {
        getKnownDevices: async () => [mockUsbDevice("only")],
      }),
    ).toBe(true);

    expect(
      await hasUniqueReconnectCandidate("webusb", "zeeweii", {
        getKnownDevices: async () => [],
      }),
    ).toBe(false);

    expect(
      await hasUniqueReconnectCandidate("webusb", "zeeweii", {
        getKnownDevices: async () => [mockUsbDevice("a"), mockUsbDevice("b")],
      }),
    ).toBe(false);

    expect(
      await hasUniqueReconnectCandidate("webusb", "zeeweii", {
        getKnownDevices: async () => {
          throw new Error("denied");
        },
      }),
    ).toBe(false);

    expect(
      await hasUniqueReconnectCandidate("webserial", "zeeweii", {
        getKnownPorts: async () => {
          throw new Error("denied");
        },
      }),
    ).toBe(false);
  });
});

describe("subscribeKnownDeviceChanges", () => {
  it("subscribes and unsubscribes connect/disconnect listeners for WebUSB", () => {
    const usbTarget = new EventTarget();
    const onChange = vi.fn();

    const unsubscribe = subscribeKnownDeviceChanges("webusb", onChange, { usb: usbTarget });
    usbTarget.dispatchEvent(new Event("connect"));
    usbTarget.dispatchEvent(new Event("disconnect"));
    expect(onChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    usbTarget.dispatchEvent(new Event("connect"));
    usbTarget.dispatchEvent(new Event("disconnect"));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("subscribes and unsubscribes connect/disconnect listeners for Web Serial", () => {
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const serialTarget = {
      addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.get(type)?.delete(listener);
      }),
    };
    const onChange = vi.fn();

    const unsubscribe = subscribeKnownDeviceChanges("webserial", onChange, { serial: serialTarget });
    expect(serialTarget.addEventListener).toHaveBeenCalledWith("connect", onChange);
    expect(serialTarget.addEventListener).toHaveBeenCalledWith("disconnect", onChange);

    for (const listener of listeners.get("connect") ?? []) {
      if (typeof listener === "function") listener(new Event("connect"));
    }
    for (const listener of listeners.get("disconnect") ?? []) {
      if (typeof listener === "function") listener(new Event("disconnect"));
    }
    expect(onChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(serialTarget.removeEventListener).toHaveBeenCalledWith("connect", onChange);
    expect(serialTarget.removeEventListener).toHaveBeenCalledWith("disconnect", onChange);
  });
});
