"use client";

import React, { useState, useEffect, useRef, useId, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Camera, Keyboard, Loader2, CheckCircle2, Plus } from "lucide-react";
import { deviceApi } from "@/lib/api";
import type { Device } from "@/lib/types";

type Registration = { device: Device; coinsAwarded: number; newBalance: number };
interface RegisterDeviceProps {
  ownerId: string;
  onSuccess: () => void;
}

export function RegisterDevice({ ownerId, onSuccess }: RegisterDeviceProps) {
  const [open, setOpen] = useState(false);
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
      const response = await deviceApi.register(code.trim().toUpperCase(), ownerId);
      if (response.success && response.data?.device.userId === ownerId) {
        setSuccessData(response.data);
        onSuccess();
      } else {
        if (response.uncertain) {
          onSuccess();
          setError("Registration wasn’t confirmed. Check Devices and History before using the code again.");
        } else {
          setError(response.error || "Unable to register device. Check the code and try again.");
        }
        setActiveTab("manual");
      }
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
  }, [onSuccess, ownerId]);

  useEffect(() => {
    if (!open) {
      setManualCode("");
      setSuccessData(null);
      setError("");
      setActiveTab("manual");
    }
  }, [open]);

  // Radix mounts the tab panel after selection. Tie camera lifetime to the preview node.
  const attachScanner = useCallback((preview: HTMLDivElement | null) => {
    if (!preview) return;
    let cancelled = false;
    let accepted = false;
    const started = import("html5-qrcode").then(async ({ Html5Qrcode }) => {
      if (cancelled) return;
      const scanner = new Html5Qrcode(preview.id);
      await scanner.start({ facingMode: "environment" }, { fps: 10 }, (decodedText) => {
        if (cancelled || accepted || busy.current) return;
        accepted = true;
        const code = decodedText.trim().toUpperCase();
        if (!/^[A-Z0-9]{8}-[0-9]{4}$/.test(code)) {
          setError("This QR doesn’t contain a manufacturer code. Enter the code manually or scan another QR.");
          setActiveTab("manual");
          return;
        }
        setManualCode(code);
        void handleRegister(code);
      }, () => { /* No QR detected in this frame. */ });
      if (!cancelled) setScannerActive(true);
      return scanner;
    }).catch(() => {
      if (!cancelled) {
        setError("Camera unavailable. Allow camera access on HTTPS or localhost, or enter the code manually.");
        setActiveTab("manual");
      }
    });
    return () => {
      cancelled = true;
      setScannerActive(false);
      // Permission can be granted after the dialog has closed.
      void started.then(scanner => scanner?.stop());
    };
  }, [handleRegister]);

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!busy.current) setOpen(value); }}>
      <DialogTrigger asChild><Button className="register-device-trigger h-11 text-base"><Plus aria-hidden />Add device</Button></DialogTrigger>
      <DialogContent className="account-dialog">
        <DialogHeader>
          <DialogTitle>{successData ? "Device added" : "Add device"}</DialogTitle>
          <DialogDescription>{successData ? "Your points are listed in History." : "Use the single-use code from your manufacturer."}</DialogDescription>
        </DialogHeader>
        {error && <p className="text-destructive" role="alert">{error}</p>}
        {successData ? (
          <div className="space-y-4 [overflow-wrap:anywhere]" role="status">
            <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="size-5 shrink-0 text-primary" />{successData.device.name}</p>
            <p>+{successData.coinsAwarded} Eco-Coins earned. Your balance is {successData.newBalance} Eco-Coins.</p>
            <Button className="h-11 w-full" onClick={() => setOpen(false)}>View devices</Button>
          </div>
        ) : (
          <Tabs value={activeTab} onValueChange={(value) => { if (!isLoading) { setError(""); setActiveTab(value); } }}>
            <TabsList aria-label="Code entry method" className="grid h-12 w-full grid-cols-2">
              <TabsTrigger value="manual" disabled={isLoading}><Keyboard aria-hidden />Enter code</TabsTrigger>
              <TabsTrigger value="scan" disabled={isLoading}><Camera aria-hidden />Scan QR</TabsTrigger>
            </TabsList>
            <TabsContent value="scan" className="space-y-3 pt-3">
              <p>Point the camera at the QR code to add the device automatically.</p>
              {open && activeTab === "scan" && <div ref={attachScanner} id={scannerId} className="min-h-48 w-full overflow-hidden rounded-lg border" />}
              <p className="text-sm text-muted-foreground" role="status">{isLoading ? "Adding device…" : scannerActive ? "Camera ready" : "Starting camera…"}</p>
            </TabsContent>
            <TabsContent value="manual" className="pt-3">
              <form onSubmit={(event) => { event.preventDefault(); void handleRegister(manualCode); }} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor={`${scannerId}-code`}>Manufacturer code</Label>
                  <Input id={`${scannerId}-code`} placeholder="ABCD1234-2500" value={manualCode} onChange={(event) => setManualCode(event.target.value.toUpperCase())} maxLength={13} pattern="[A-Z0-9]{8}-[0-9]{4}" required className="font-mono text-lg" disabled={isLoading} aria-describedby={`${scannerId}-help`} />
                  <p id={`${scannerId}-help`} className="text-sm text-muted-foreground">8 letters or digits, a hyphen, then 4 digits.</p>
                </div>
                <Button type="submit" className="h-11 w-full" disabled={isLoading || !/^[A-Z0-9]{8}-[0-9]{4}$/.test(manualCode)}>
                  {isLoading ? <><Loader2 className="size-4 animate-spin" />Adding device…</> : "Register device"}
                </Button>
              </form>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
