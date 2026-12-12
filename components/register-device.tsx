"use client";

import React, { useState, useEffect, useRef, useId, useCallback } from "react";
import { Html5Qrcode } from "html5-qrcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Camera, Keyboard, Loader2, CheckCircle2, Coins } from "lucide-react";
import { deviceApi } from "@/lib/api";
import type { Device } from "@/lib/types";

type Registration = { device: Device; coinsAwarded: number; newBalance: number };
interface RegisterDeviceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function RegisterDevice({ open, onOpenChange, onSuccess }: RegisterDeviceProps) {
  const [activeTab, setActiveTab] = useState("manual");
  const [manualCode, setManualCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [scannerActive, setScannerActive] = useState(false);
  const [successData, setSuccessData] = useState<Registration | null>(null);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const scannerId = useId().replace(/:/g, "");

  const handleRegister = useCallback(async (code: string) => {
    if (busy.current) return;
    busy.current = true;
    setIsLoading(true);
    setError("");
    try {
      const response = await deviceApi.register(code.trim().toUpperCase());
      if (response.success && response.data) {
        setSuccessData(response.data);
        onSuccess();
      } else {
        setError(response.error || "Unable to register device. Retry the same code to check its status.");
        setActiveTab("manual");
      }
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
  }, [onSuccess]);

  useEffect(() => {
    if (!open) {
      setManualCode("");
      setSuccessData(null);
      setError("");
      setActiveTab("manual");
    }
  }, [open]);

  useEffect(() => {
    if (!open || activeTab !== "scan" || successData) return;
    let cancelled = false;
    let accepted = false;
    const scanner = new Html5Qrcode(scannerId);
    const stop = async () => {
      if (scanner.isScanning) await scanner.stop();
      scanner.clear();
    };
    scanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 250, height: 250 } },
      (decodedText) => {
        if (cancelled || accepted || busy.current) return;
        accepted = true;
        scanner.pause(true);
        setManualCode(decodedText.trim().toUpperCase());
        void handleRegister(decodedText);
      },
      () => { /* No QR detected in this frame; continue scanning. */ },
    ).then(async () => {
      if (cancelled) await stop();
      else setScannerActive(true);
    }).catch(() => {
      if (!cancelled) {
        setError("Camera unavailable. Allow camera access on HTTPS or localhost, or enter the code manually.");
        setActiveTab("manual");
      }
    });
    return () => {
      cancelled = true;
      setScannerActive(false);
      // If start is still pending, its completion above releases the camera.
      if (scanner.isScanning) void stop().catch(() => undefined);
    };
  }, [open, activeTab, successData, scannerId, handleRegister]);

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!isLoading) onOpenChange(value); }}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Camera className="h-5 w-5" />Register New Device</DialogTitle>
          <DialogDescription>Scan a manufacturer QR code or enter the code manually</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription role="alert">{error}</AlertDescription></Alert>}
        {successData ? (
          <div className="space-y-4 py-4" role="status">
            <CheckCircle2 className="h-16 w-16 text-green-600 mx-auto" />
            <Alert><AlertDescription>
              <strong>Device registered</strong>
              <div className="mt-2 space-y-1 text-sm">
                <p>Device: {successData.device.name}</p>
                <p className="flex items-center gap-1"><Coins className="h-4 w-4" />Earned: +{successData.coinsAwarded} Eco-Coins</p>
                <p>New balance: {successData.newBalance} Eco-Coins</p>
              </div>
            </AlertDescription></Alert>
            <Button className="w-full" onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        ) : (
          <Tabs value={activeTab} onValueChange={(value) => { if (!isLoading) setActiveTab(value); }}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="scan" disabled={isLoading}><Camera className="h-4 w-4 mr-2" />Scan QR</TabsTrigger>
              <TabsTrigger value="manual" disabled={isLoading}><Keyboard className="h-4 w-4 mr-2" />Enter Code</TabsTrigger>
            </TabsList>
            <TabsContent value="scan" className="space-y-4">
              <Card>
                <CardHeader><CardTitle className="text-base">QR Code Scanner</CardTitle><CardDescription>Position the manufacturer code within the frame</CardDescription></CardHeader>
                <CardContent>
                  <div id={scannerId} className="w-full rounded-lg overflow-hidden border" style={{ minHeight: "300px" }} />
                  <p className="mt-4 text-sm text-muted-foreground" role="status">{isLoading ? "Registering device…" : scannerActive ? "Camera ready" : "Starting camera…"}</p>
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="manual" className="space-y-4">
              <Card>
                <CardHeader><CardTitle className="text-base">Manual Code Entry</CardTitle><CardDescription>Enter the 13-character manufacturer code</CardDescription></CardHeader>
                <CardContent>
                  <form onSubmit={(event) => { event.preventDefault(); void handleRegister(manualCode); }} className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor={`${scannerId}-code`}>Manufacturer code</Label>
                      <Input id={`${scannerId}-code`} placeholder="ABCD1234-2500" value={manualCode} onChange={(event) => setManualCode(event.target.value.toUpperCase())} maxLength={13} pattern="[A-Z0-9]{8}-[0-9]{4}" required className="font-mono text-lg text-center" disabled={isLoading} />
                      <p className="text-xs text-muted-foreground text-center">8 letters or digits, hyphen, then 4 digits</p>
                    </div>
                    <Button type="submit" className="w-full" disabled={isLoading || !/^[A-Z0-9]{8}-[0-9]{4}$/.test(manualCode)}>
                      {isLoading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Registering…</> : "Register Device"}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
