"""Small temporal classifiers; padded steps never enter the recurrent state."""
import torch
from torch import nn
from .contract import FEATURE_COUNT, LABELS


class TemporalClassifier(nn.Module):
    def __init__(self, architecture="lstm", hidden_size=64, dropout=0.3):
        super().__init__()
        if architecture not in ("lstm", "gru", "mean"):
            raise ValueError("Supported architectures: lstm, gru, mean")
        self.architecture = architecture
        self.recurrent = ((nn.LSTM if architecture == "lstm" else nn.GRU)(
            FEATURE_COUNT, hidden_size, batch_first=True) if architecture != "mean"
            else nn.Linear(FEATURE_COUNT, hidden_size))
        self.head = nn.Sequential(nn.Dropout(dropout), nn.Linear(hidden_size, len(LABELS)))

    def forward(self, values, lengths):
        if self.architecture == "mean":
            mask = torch.arange(values.shape[1], device=values.device)[None] < lengths.to(values.device)[:, None]
            pooled = (values * mask[..., None]).sum(1) / lengths.to(values.device)[:, None]
            hidden = torch.relu(self.recurrent(pooled))
        else:
            packed = nn.utils.rnn.pack_padded_sequence(values, lengths.cpu(), batch_first=True, enforce_sorted=False)
            _, state = self.recurrent(packed)
            hidden = (state[0] if self.architecture == "lstm" else state)[-1]
        return self.head(hidden)


def require_cuda(device="cuda:0"):
    """Fail closed; training has no CPU or MPS fallback."""
    if not str(device).startswith("cuda") or not torch.cuda.is_available():
        raise RuntimeError("CUDA GPU is mandatory for training. CPU fallback is disabled.")
    selected = torch.device(device)
    # Exercise a CUDA kernel instead of trusting driver enumeration alone.
    probe = torch.ones((32, 32), device=selected)
    if (probe @ probe)[0, 0].item() != 32:
        raise RuntimeError("CUDA kernel verification failed.")
    torch.cuda.synchronize(selected)
    return selected
