"""Lightweight temporal classifiers; padded steps never contaminate sequence state."""
import math
import torch
from torch import nn
from .contract import FEATURE_COUNT, LABELS

SUPPORTED_ARCHITECTURES = ("lstm", "gru", "mean", "mstcn_attn", "conformer_lite", "bilstm_attn", "bigru_attn")
TEMPORAL_ARCHITECTURES = ("lstm", "gru", "mstcn_attn", "conformer_lite", "bilstm_attn", "bigru_attn")


def lengths_to_mask(lengths: torch.Tensor, max_len: int, device: torch.device) -> torch.Tensor:
    return (torch.arange(max_len, device=device)[None, :] < lengths.to(device)[:, None]).to(torch.float32)


class MaskedAttentionPool(nn.Module):
    def __init__(self, hidden_size: int):
        super().__init__()
        self.score = nn.Sequential(
            nn.Linear(hidden_size, hidden_size // 2),
            nn.Tanh(),
            nn.Linear(hidden_size // 2, 1),
        )

    def forward(self, x: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        logits = self.score(x).squeeze(-1)
        masked_logits = logits + (1.0 - valid_mask) * (-1e4)
        weights = torch.softmax(masked_logits, dim=1) * valid_mask
        weights = weights / weights.sum(dim=1, keepdim=True).clamp(min=1e-6)
        return (x * weights.unsqueeze(-1)).sum(dim=1)


class DepthwiseTemporalBlock(nn.Module):
    def __init__(self, channels: int, dilation: int, dropout: float):
        super().__init__()
        self.dw = nn.Conv1d(
            channels,
            channels,
            kernel_size=3,
            padding=dilation,
            dilation=dilation,
            groups=channels,
        )
        self.pw = nn.Conv1d(channels, channels, kernel_size=1)
        self.norm = nn.LayerNorm(channels)
        self.act = nn.GELU()
        self.drop = nn.Dropout(dropout)

    def forward(self, x: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        mask_col = valid_mask.unsqueeze(-1)
        masked = x * mask_col
        h = self.pw(self.dw(masked.transpose(1, 2))).transpose(1, 2)
        h = self.drop(self.act(self.norm(h)))
        return (masked + h) * mask_col


class MSTCNAttentionClassifier(nn.Module):
    """Multi-scale depthwise-separable TCN + masked attention pooling (ONNX-native)."""

    def __init__(self, input_size: int = FEATURE_COUNT, hidden_size: int = 96, dropout: float = 0.3,
                 num_classes: int = len(LABELS)):
        super().__init__()
        self.architecture = "mstcn_attn"
        self.input_size = input_size
        self.hidden_size = hidden_size
        self.stem = nn.Sequential(
            nn.Linear(input_size, hidden_size),
            nn.LayerNorm(hidden_size),
            nn.GELU(),
            nn.Dropout(dropout),
        )
        self.blocks = nn.ModuleList([
            DepthwiseTemporalBlock(hidden_size, dilation=1, dropout=dropout),
            DepthwiseTemporalBlock(hidden_size, dilation=2, dropout=dropout),
            DepthwiseTemporalBlock(hidden_size, dilation=4, dropout=dropout),
        ])
        self.pool = MaskedAttentionPool(hidden_size)
        self.head = nn.Sequential(
            nn.LayerNorm(hidden_size),
            nn.Dropout(dropout),
            nn.Linear(hidden_size, num_classes),
        )

    def forward_masked(self, values: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        mask = valid_mask.to(values.dtype)
        x = self.stem(values) * mask.unsqueeze(-1)
        for block in self.blocks:
            x = block(x, mask)
        return self.head(self.pool(x, mask))

    def forward(self, values: torch.Tensor, lengths: torch.Tensor) -> torch.Tensor:
        mask = lengths_to_mask(lengths, values.shape[1], values.device)
        return self.forward_masked(values, mask)


class ConformerLiteBlock(nn.Module):
    def __init__(self, d_model: int, num_heads: int, dropout: float):
        super().__init__()
        self.num_heads = num_heads
        self.head_dim = d_model // num_heads
        self.ff1 = nn.Sequential(
            nn.LayerNorm(d_model),
            nn.Linear(d_model, d_model * 2),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model * 2, d_model),
            nn.Dropout(dropout),
        )
        self.attn_norm = nn.LayerNorm(d_model)
        self.qkv = nn.Linear(d_model, d_model * 3)
        self.out_proj = nn.Linear(d_model, d_model)
        self.attn_drop = nn.Dropout(dropout)

        self.conv_norm = nn.LayerNorm(d_model)
        self.conv_pw1 = nn.Conv1d(d_model, d_model, kernel_size=1)
        self.conv_dw = nn.Conv1d(d_model, d_model, kernel_size=7, padding=3, groups=d_model)
        self.conv_post_norm = nn.LayerNorm(d_model)
        self.conv_pw2 = nn.Conv1d(d_model, d_model, kernel_size=1)
        self.conv_act = nn.GELU()
        self.conv_drop = nn.Dropout(dropout)

        self.ff2 = nn.Sequential(
            nn.LayerNorm(d_model),
            nn.Linear(d_model, d_model * 2),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model * 2, d_model),
            nn.Dropout(dropout),
        )
        self.final_norm = nn.LayerNorm(d_model)

    def _masked_attention(self, x: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        b, t, d = x.shape
        qkv = self.qkv(self.attn_norm(x)).reshape(b, t, 3, self.num_heads, self.head_dim)
        q = qkv[:, :, 0].transpose(1, 2)
        k = qkv[:, :, 1].transpose(1, 2)
        v = qkv[:, :, 2].transpose(1, 2)
        scale = 1.0 / math.sqrt(self.head_dim)
        scores = torch.matmul(q, k.transpose(-2, -1)) * scale
        key_mask = (1.0 - valid_mask).unsqueeze(1).unsqueeze(2) * (-1e4)
        attn = torch.softmax(scores + key_mask, dim=-1) * valid_mask.unsqueeze(1).unsqueeze(2)
        attn = attn / attn.sum(dim=-1, keepdim=True).clamp(min=1e-6)
        attn = self.attn_drop(attn)
        context = torch.matmul(attn, v).transpose(1, 2).reshape(b, t, d)
        return self.attn_drop(self.out_proj(context))

    def forward(self, x: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        mask_col = valid_mask.unsqueeze(-1)
        x = (x + 0.5 * self.ff1(x)) * mask_col
        x = (x + self._masked_attention(x, valid_mask)) * mask_col
        c = self.conv_norm(x) * mask_col
        c = self.conv_act(self.conv_pw1(c.transpose(1, 2)))
        c = c * valid_mask.unsqueeze(1)
        c = self.conv_dw(c).transpose(1, 2)
        c = self.conv_act(self.conv_post_norm(c))
        c = self.conv_drop(self.conv_pw2(c.transpose(1, 2)).transpose(1, 2))
        x = (x + c) * mask_col
        x = (x + 0.5 * self.ff2(x)) * mask_col
        return self.final_norm(x) * mask_col


class ConformerLiteClassifier(nn.Module):
    """Lightweight Conformer + masked attention pooling (ONNX-native)."""

    def __init__(self, input_size: int = FEATURE_COUNT, hidden_size: int = 96, dropout: float = 0.3,
                 num_classes: int = len(LABELS), num_heads: int = 4, num_layers: int = 2, max_len: int = 160):
        super().__init__()
        if hidden_size % num_heads != 0:
            num_heads = 4 if hidden_size % 4 == 0 else 2
        self.architecture = "conformer_lite"
        self.input_size = input_size
        self.hidden_size = hidden_size
        self.stem = nn.Sequential(
            nn.Linear(input_size, hidden_size),
            nn.LayerNorm(hidden_size),
            nn.GELU(),
            nn.Dropout(dropout),
        )
        position = torch.arange(max_len, dtype=torch.float32).unsqueeze(1)
        div_term = torch.exp(
            torch.arange(0, hidden_size, 2, dtype=torch.float32) * (-math.log(10000.0) / hidden_size)
        )
        pe = torch.zeros(1, max_len, hidden_size, dtype=torch.float32)
        pe[0, :, 0::2] = torch.sin(position * div_term)
        pe[0, :, 1::2] = torch.cos(position * div_term[: hidden_size // 2])
        self.register_buffer("pe", pe, persistent=False)
        self.blocks = nn.ModuleList([
            ConformerLiteBlock(hidden_size, num_heads=num_heads, dropout=dropout)
            for _ in range(num_layers)
        ])
        self.pool = MaskedAttentionPool(hidden_size)
        self.head = nn.Sequential(
            nn.LayerNorm(hidden_size),
            nn.Dropout(dropout),
            nn.Linear(hidden_size, num_classes),
        )

    def forward_masked(self, values: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        mask = valid_mask.to(values.dtype)
        steps = values.shape[1]
        x = (self.stem(values) + self.pe[:, :steps, :]) * mask.unsqueeze(-1)
        for block in self.blocks:
            x = block(x, mask)
        return self.head(self.pool(x, mask))

    def forward(self, values: torch.Tensor, lengths: torch.Tensor) -> torch.Tensor:
        mask = lengths_to_mask(lengths, values.shape[1], values.device)
        return self.forward_masked(values, mask)


class BiRNNAttentionClassifier(nn.Module):
    """Bidirectional 2-layer LSTM/GRU + MaskedAttentionPool (padding-invariant & ONNX-native)."""

    def __init__(
        self,
        cell: str = "lstm",
        input_size: int = FEATURE_COUNT,
        hidden_size: int = 96,
        dropout: float = 0.3,
        num_classes: int = len(LABELS),
        num_layers: int = 2,
    ):
        super().__init__()
        if cell not in ("lstm", "gru"):
            raise ValueError("BiRNNAttentionClassifier supports 'lstm' or 'gru'.")
        self.architecture = f"bi{cell}_attn"
        self.input_size = input_size
        self.hidden_size = hidden_size
        self.stem = nn.Sequential(
            nn.Linear(input_size, hidden_size),
            nn.LayerNorm(hidden_size),
            nn.GELU(),
            nn.Dropout(dropout),
        )
        rnn_cls = nn.LSTM if cell == "lstm" else nn.GRU
        self.rnn = rnn_cls(
            hidden_size,
            hidden_size,
            num_layers=num_layers,
            batch_first=True,
            bidirectional=True,
            dropout=dropout if num_layers > 1 else 0.0,
        )
        out_dim = hidden_size * 2
        self.post_norm = nn.LayerNorm(out_dim)
        self.pool = MaskedAttentionPool(out_dim)
        self.head = nn.Sequential(
            nn.LayerNorm(out_dim),
            nn.Dropout(dropout),
            nn.Linear(out_dim, num_classes),
        )

    def forward(self, values: torch.Tensor, lengths: torch.Tensor) -> torch.Tensor:
        mask = lengths_to_mask(lengths, values.shape[1], values.device)
        x = self.stem(values) * mask.unsqueeze(-1)
        packed = nn.utils.rnn.pack_padded_sequence(
            x, lengths.cpu(), batch_first=True, enforce_sorted=False
        )
        out_packed, _ = self.rnn(packed)
        out, _ = nn.utils.rnn.pad_packed_sequence(
            out_packed, batch_first=True, total_length=values.shape[1]
        )
        out = self.post_norm(out) * mask.unsqueeze(-1)
        return self.head(self.pool(out, mask))

    def forward_masked(self, values: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        mask = valid_mask.to(values.dtype)
        lengths = mask.sum(dim=1).to(torch.long).clamp(min=1)
        if not torch.onnx.is_in_onnx_export():
            return self.forward(values, lengths)
        # Browser/ONNX inference runs with batch_size=1; slicing to the active valid length
        # guarantees exact backward-pass invariance without pack_padded_sequence ops.
        max_len = lengths.max()
        trimmed_values = values[:, :max_len, :]
        trimmed_mask = mask[:, :max_len]
        x = self.stem(trimmed_values) * trimmed_mask.unsqueeze(-1)
        out, _ = self.rnn(x)
        out = self.post_norm(out) * trimmed_mask.unsqueeze(-1)
        return self.head(self.pool(out, trimmed_mask))


class TemporalClassifier(nn.Module):
    def __init__(self, architecture="lstm", hidden_size=64, dropout=0.3, input_size=FEATURE_COUNT):
        super().__init__()
        if architecture not in ("lstm", "gru", "mean"):
            raise ValueError("Supported architectures: lstm, gru, mean")
        self.architecture = architecture
        self.input_size = input_size
        self.hidden_size = hidden_size
        self.recurrent = ((nn.LSTM if architecture == "lstm" else nn.GRU)(
            input_size, hidden_size, batch_first=True) if architecture != "mean"
            else nn.Linear(input_size, hidden_size))
        self.head = nn.Sequential(nn.Dropout(dropout), nn.Linear(hidden_size, len(LABELS)))

    def forward_masked(self, values: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        mask = valid_mask.to(values.dtype)
        lengths = mask.sum(dim=1).clamp(min=1.0)
        if self.architecture == "mean":
            pooled = (values * mask.unsqueeze(-1)).sum(dim=1) / lengths.unsqueeze(-1)
            hidden = torch.relu(self.recurrent(pooled))
        else:
            out, _ = self.recurrent(values)
            last_idx = (lengths.to(torch.long) - 1).view(-1, 1, 1).expand(-1, 1, self.hidden_size)
            hidden = torch.gather(out, dim=1, index=last_idx).squeeze(1)
        return self.head(hidden)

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


class MaskedOnnxWrapper(nn.Module):
    """Wraps a model supporting forward_masked(values, valid_mask) for clean ONNX export."""

    def __init__(self, inner: nn.Module):
        super().__init__()
        self.inner = inner

    def forward(self, values: torch.Tensor, valid_mask: torch.Tensor) -> torch.Tensor:
        if hasattr(self.inner, "forward_masked"):
            return self.inner.forward_masked(values, valid_mask)
        lengths = valid_mask.sum(dim=1).to(torch.long).clamp(min=1)
        return self.inner(values, lengths)


def build_word_model(architecture="lstm", input_size=FEATURE_COUNT, hidden_size=64, dropout=0.3,
                     num_classes=len(LABELS)):
    if architecture in ("lstm", "gru", "mean"):
        return TemporalClassifier(architecture, hidden_size=hidden_size, dropout=dropout, input_size=input_size)
    if architecture == "mstcn_attn":
        return MSTCNAttentionClassifier(input_size=input_size, hidden_size=hidden_size,
                                        dropout=dropout, num_classes=num_classes)
    if architecture == "conformer_lite":
        return ConformerLiteClassifier(input_size=input_size, hidden_size=hidden_size,
                                       dropout=dropout, num_classes=num_classes)
    if architecture == "bilstm_attn":
        return BiRNNAttentionClassifier("lstm", input_size=input_size, hidden_size=hidden_size,
                                        dropout=dropout, num_classes=num_classes)
    if architecture == "bigru_attn":
        return BiRNNAttentionClassifier("gru", input_size=input_size, hidden_size=hidden_size,
                                        dropout=dropout, num_classes=num_classes)
    raise ValueError(f"Unsupported architecture: {architecture}")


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
