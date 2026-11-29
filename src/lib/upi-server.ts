import QRCode from "qrcode";
import { prisma } from "./prisma";
import { DEFAULT_MERCHANT_NAME, DEFAULT_UPI_ID } from "./upi";

export interface UpiConfig {
  upiId: string;
  merchantName: string;
  upiEnabled: boolean;
}

export async function getActiveUpiConfig(): Promise<UpiConfig> {
  const setting = await prisma.platformSetting.findUnique({
    where: { id: "platform" },
    select: {
      upiId: true,
      upiMerchantName: true,
      upiEnabled: true,
    },
  });

  return {
    upiId: setting?.upiId?.trim() || DEFAULT_UPI_ID,
    merchantName: setting?.upiMerchantName?.trim() || DEFAULT_MERCHANT_NAME,
    upiEnabled: setting?.upiEnabled ?? true,
  };
}

export async function generateUpiQrDataUrl(upiUri: string): Promise<string> {
  return QRCode.toDataURL(upiUri, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: "#181614",
      light: "#FFFFFF",
    },
  });
}
