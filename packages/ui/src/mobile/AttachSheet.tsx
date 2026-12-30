import { AtSign, Camera, File, Image } from "lucide-react";
import { PhoneNote, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

export interface AttachSheetProps {
  isOpen: boolean;
  onClose: () => void;
  // Why no images can go with a message.
  noImages?: string;
  onTakePhoto: () => void;
  onPickPhotos: () => void;
  onPickFiles: () => void;
  onMention: () => void;
}

// What can go with a message: something from the phone, or a mention of what's
// on the computer.
export function AttachSheet({
  isOpen,
  onClose,
  noImages,
  onTakePhoto,
  onPickPhotos,
  onPickFiles,
  onMention,
}: AttachSheetProps) {
  const rows = [
    ...(noImages
      ? []
      : [
          {
            id: "camera",
            label: "Take a photo",
            icon: Camera,
            run: onTakePhoto,
          },
          { id: "photos", label: "Photos", icon: Image, run: onPickPhotos },
        ]),
    { id: "files", label: "Files on this phone", icon: File, run: onPickFiles },
    {
      id: "mention",
      label: "Mention a file, thread or terminal",
      icon: AtSign,
      run: onMention,
    },
  ];
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Attach">
      <PhoneRows
        label="Attach"
        rows={rows.map(({ run: _, ...row }) => row)}
        onActivate={(id) => rows.find((row) => row.id === id)?.run()}
      />
      {noImages && <PhoneNote>{noImages}</PhoneNote>}
    </PhoneSheet>
  );
}
