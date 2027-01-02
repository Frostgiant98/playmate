import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('players', '0001_initial'),
        ('rooms', '0003_roomseat'),
    ]

    operations = [
        migrations.CreateModel(
            name='LudoTurnEvent',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('event_id', models.CharField(max_length=64)),
                ('expected_version', models.PositiveIntegerField()),
                ('turn_id', models.PositiveIntegerField()),
                ('payload', models.JSONField(default=dict)),
                ('accepted', models.BooleanField(default=False)),
                ('error_detail', models.CharField(blank=True, default='', max_length=240)),
                ('result_version', models.PositiveIntegerField(blank=True, null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('player', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='ludo_turn_events', to='players.guestplayer')),
                ('room', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='ludo_turn_events', to='rooms.room')),
            ],
            options={'ordering': ['created_at']},
        ),
        migrations.AddConstraint(
            model_name='ludoturnevent',
            constraint=models.UniqueConstraint(fields=('room', 'event_id'), name='unique_ludo_turn_event'),
        ),
        migrations.AddIndex(
            model_name='ludoturnevent',
            index=models.Index(fields=['room', 'player', 'created_at'], name='ludo_turn_rate_idx'),
        ),
    ]
