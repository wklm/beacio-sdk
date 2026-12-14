import React, { useState, useCallback, useEffect, useRef } from 'react';
import type { BeacioDevice } from '@beacio/core';
import { useScan } from '../hooks/useScan';
import { useDevice } from '../hooks/useDevice';
import type { BluetoothLEScanFilter } from '../types';

interface DeviceScannerProps {
  onDeviceSelected?: (device: BeacioDevice) => void;
  filters?: Array<BluetoothLEScanFilter>;
  className?: string;
  showRssi?: boolean;
  sortByRssi?: boolean;
  maxDevices?: number;
  scanDuration?: number;
  autoConnect?: boolean;
}

interface DeviceItemProps {
  device: BeacioDevice;
  onSelect: (device: BeacioDevice) => void;
  isConnecting?: boolean;
  isConnected?: boolean;
}

function DeviceItem({ device, onSelect, isConnecting, isConnected }: DeviceItemProps) {
  return (
    <li className="device-item" data-beacio-device="" data-beacio-state={isConnected ? 'connected' : isConnecting ? 'connecting' : 'idle'}>
      <button type="button"
        onClick={() => onSelect(device)}
        disabled={isConnecting}
        className={`device-button ${isConnected ? 'connected' : ''} ${isConnecting ? 'connecting' : ''}`}
        aria-label={`Select ${device.name ?? 'Unknown Device'}`}
        data-beacio-device-button=""
      >
        <div className="device-info" data-beacio-device-info="">
          <span className="device-name" data-beacio-device-name="">{device.name ?? 'Unknown Device'}</span>
          <span className="device-id" data-beacio-device-id="">{device.id}</span>
        </div>
        {isConnected && <span className="connection-status" data-beacio-device-status="">Connected</span>}
        {isConnecting && <span className="connection-status" data-beacio-device-status="">Connecting...</span>}
      </button>
    </li>
  );
}

/**
 * DeviceScanner - Full-featured device scanner UI component
 */
export function DeviceScanner(props: DeviceScannerProps) {
  const {
    onDeviceSelected,
    filters,
    className,
    maxDevices = 10,
    scanDuration,
    autoConnect = false,
  } = props;

  const { scanState, devices, start, stop, error, clear } = useScan();
  const [selectedDevice, setSelectedDevice] = useState<BeacioDevice | null>(null);
  const [pendingAutoConnect, setPendingAutoConnect] = useState(false);
  const { connectionState, connect } = useDevice(selectedDevice);

  // AIDEV-NOTE: the scanDuration timer is owned here so that stopping, restarting or
  // unmounting cancels it. Otherwise a stopped scan's timer would stop the next scan
  // early, since useScan.stop() acts on whatever scan is current.
  const scanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanGeneration = useRef(0);
  const clearScanTimer = useCallback(() => {
    // Permission may still be pending, before there is a timer to cancel.
    scanGeneration.current += 1;
    if (scanTimerRef.current !== null) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
  }, []);

  const handleStartScan = useCallback(async () => {
    clearScanTimer();
    const generation = scanGeneration.current;
    clear();
    await start(filters === undefined ? undefined : { filters });

    if (scanDuration && generation === scanGeneration.current) {
      scanTimerRef.current = setTimeout(() => {
        scanTimerRef.current = null;
        stop();
      }, scanDuration);
    }
  }, [start, stop, clear, filters, scanDuration, clearScanTimer]);

  const handleStopScan = useCallback(() => {
    clearScanTimer();
    stop();
  }, [clearScanTimer, stop]);

  // Changing the provider core also replaces start and invalidates the timer.
  useEffect(() => clearScanTimer, [clearScanTimer, start]);

  const handleDeviceSelect = useCallback((device: BeacioDevice) => {
    setSelectedDevice(device);
    onDeviceSelected?.(device);
    if (autoConnect) {
      setPendingAutoConnect(true);
    }
  }, [autoConnect, onDeviceSelected]);

  // Deferred auto-connect: waits for useDevice to resolve the new device
  useEffect(() => {
    if (pendingAutoConnect && connectionState === 'disconnected') {
      setPendingAutoConnect(false);
      void connect();
    }
  }, [pendingAutoConnect, connectionState, connect]);

  const visibleDevices = devices.slice(0, maxDevices);
  // AIDEV-NOTE: useScan.stop() leaves scanState 'stopped', not 'idle'. The Start/Stop
  // button is the scanner's one visible scanning signal, so every state that is
  // not 'scanning' must offer Start Scan again or the stopped scanner has no controls.
  const isScanning = scanState === 'scanning';

  return (
    <div className={`device-scanner ${className || ''}`} data-beacio-scanner="" data-beacio-state={scanState}>
      <div className="scanner-header" data-beacio-scanner-header="">
        <h2>Bluetooth Device Scanner</h2>
      </div>

      <div className="scanner-controls" data-beacio-scanner-controls="">
        {!isScanning && (
          <button type="button" 
            onClick={handleStartScan}
            className="scan-button start"
            aria-label="Start scanning for Bluetooth devices"
          >
            Start Scan
          </button>
        )}
        {isScanning && (
          <button type="button" 
            onClick={handleStopScan}
            className="scan-button stop"
            aria-label="Stop scanning"
          >
            Stop Scan
          </button>
        )}
        {!isScanning && devices.length > 0 && (
          <button type="button" 
            onClick={clear}
            className="scan-button clear"
            aria-label="Clear discovered devices"
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <div className="scanner-error" role="alert" data-beacio-scanner-error="">
          <span className="error-message">{error.message}</span>
        </div>
      )}

      {visibleDevices.length > 0 && (
        <ul className="device-list" role="list" data-beacio-device-list="">
          {visibleDevices.map(device => (
            <DeviceItem
              key={device.id}
              device={device}
              onSelect={handleDeviceSelect}
              isConnecting={selectedDevice?.id === device.id && connectionState === 'connecting'}
              isConnected={selectedDevice?.id === device.id && connectionState === 'connected'}
            />
          ))}
        </ul>
      )}

      {/* AIDEV-NOTE: the live region is always mounted so assistive tech announces
          "Searching for devices..." when it appears; a region inserted together with
          its text is not reliably announced. It is the scanner's only non-visual
          scanning signal (the header status text was removed). */}
      <div role="status">
        {isScanning && devices.length === 0 && (
          <div className="scanner-empty" data-beacio-scanner-empty="">
            <div className="scanning-animation" data-beacio-scanner-animation="" aria-hidden="true">
              <div className="pulse"></div>
              <div className="pulse"></div>
              <div className="pulse"></div>
            </div>
            <p>Searching for devices...</p>
          </div>
        )}
      </div>
    </div>
  );
}
