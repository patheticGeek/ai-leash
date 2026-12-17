import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import PdfView from "./PdfView";

// A two-page PDF, written out by hand (pdf.js rebuilds the missing xref).
function samplePdf(): Uint8Array {
  const text = (n: number) => {
    const stream = `BT /F1 36 Tf 72 700 Td (Page ${n}) Tj ET`;
    return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  };
  // Page n's text is object 3 + n.
  const page = (n: number) =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${3 + n} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [6 0 R 7 0 R] /Count 2 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    text(1),
    text(2),
    page(1),
    page(2),
  ];
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("");
  return new TextEncoder().encode(
    `%PDF-1.4\n${body}trailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  );
}

const meta = {
  title: "UI/PdfView",
  component: PdfView,
  args: { data: samplePdf(), name: "sample.pdf" },
  decorators: [
    (Story) => (
      <VStack width={480} height={480}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof PdfView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Broken: Story = {
  args: { data: new TextEncoder().encode("not a pdf"), name: "broken.pdf" },
};
